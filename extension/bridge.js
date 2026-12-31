// Only the local, top-level CandidatureFlow page can receive a connection.
// The page sees a connection ID, never task tickets or the isolated-world messages.
(async () => {
  if (window !== window.top || !/^http:\/\/(127\.0\.0\.1|localhost):(5173|8787)$/.test(location.origin))
    return;
  const health = await fetch('/api/health', { redirect: 'error' }).then((r) => r.json());
  if (health?.service !== 'CandidatureFlow API') return;
  const root = document.documentElement;
  const ports = new Map();
  let client;
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL('popup.html') ||
      !client ||
      root.dataset.flowChrome !== client
    )
      return;
    if (message.type === 'flowReview')
      window.dispatchEvent(new CustomEvent('flowReview', { detail: message.url }));
    if (message.type === 'flowReview' || message.type === 'flowStatus') reply(true);
  });
  const stream = new EventSource('/api/chrome/events');
  function status(id) {
    if (id) {
      root.dataset.flowChrome = id;
      root.dataset.flowChromeVersion = chrome.runtime.getManifest().version;
    } else delete root.dataset.flowChrome;
    window.dispatchEvent(new Event('flowChrome'));
  }
  function clear() {
    status();
    client = undefined;
    for (const port of ports.values()) port.disconnect();
    ports.clear();
  }
  stream.onerror = clear;
  window.addEventListener(
    'pagehide',
    () => {
      stream.close();
      clear();
    },
    { once: true },
  );
  stream.onmessage = async (e) => {
    const task = JSON.parse(e.data);
    if (task.kind === 'hello') {
      client = task.client;
      try {
        if (await chrome.runtime.sendMessage({ type: 'flowReady' })) {
          const ack = await fetch('/api/chrome/ready', {
            method: 'POST',
            redirect: 'error',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client: task.client }),
          });
          if (ack.ok && client === task.client) status(client);
          else clear();
        }
      } catch {
        clear();
      }
      return;
    }
    if (!client) return;
    if (task.kind === 'focus') {
      ports.get(task.ticket)?.postMessage({ focus: true });
      return;
    }
    if (task.kind !== 'run' || ports.has(task.ticket)) return;
    const port = chrome.runtime.connect({ name: 'flowBatch' });
    ports.set(task.ticket, port);
    const timer = setInterval(() => {
      try {
        port.postMessage({ keepAlive: true });
      } catch {
        clearInterval(timer);
      }
    }, 20000);
    let seq = 0,
      ended = false;
    const submit = async (op) => {
      const res = await fetch('/api/chrome/step', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...op, client, ticket: task.ticket, url: task.target, seq: ++seq }),
      });
      if (!res.ok) throw Error();
      return res.json();
    };
    port.onDisconnect.addListener(() => {
      clearInterval(timer);
      ports.delete(task.ticket);
      if (!ended && client) submit({ action: 'closed' }).catch(() => {});
    });
    port.onMessage.addListener(async (op) => {
      try {
        const reply = await submit(op);
        if (op.action === 'closed' || (op.action === 'finish' && !op.held)) ended = true;
        port.postMessage(reply);
      } catch {
        clearInterval(timer);
        if (!ended && client) submit({ action: 'closed' }).catch(() => {});
        port.disconnect();
        ports.delete(task.ticket);
      }
    });
    port.postMessage({ target: task.target, auto: task.auto });
  };
})().catch(() => {});
