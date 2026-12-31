// Only operate on new tabs created for a verified local batch. No cookie access,
// reuse of existing tabs, interception of request bodies or changes to requests.
const host = 'https://jobs.smartrecruiters.com';
const requests = { urls: [host + '/*'], types: ['main_frame', 'xmlhttprequest'] };
const sessions = new Map();
// Serialize tab creation through navigation commit. Filling can then run in parallel.
let opening = Promise.resolve();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const trusted = (sender) =>
  sender.id === chrome.runtime.id &&
  sender.frameId === 0 &&
  sender.tab?.id &&
  /^http:\/\/(127\.0\.0\.1|localhost):(5173|8787)$/.test(sender.origin) &&
  new URL(sender.url).origin === sender.origin;
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'flowReady' && trusted(sender)) {
    chrome.permissions
      .contains({ origins: [host + '/*'] })
      .then(async (allowed) => {
        if (allowed) await chrome.storage.session.set({ appTab: sender.tab.id });
        reply(allowed);
      })
      .catch(() => reply(false));
    return true;
  }
});
chrome.webRequest.onBeforeRequest.addListener((r) => {
  const job = sessions.get(r.tabId);
  if (!job) return;
  if (r.type === 'main_frame' && (r.url !== job.target || (!job.submitting && job.loaded)))
    job.changed = true;
  if (job.submitting && r.url === job.target && r.method === 'POST' && r.initiator === host && !job.request)
    job.request = r.requestId;
}, requests);
chrome.webRequest.onCompleted.addListener((r) => {
  const job = sessions.get(r.tabId);
  if (!job || job.changed) return;
  if (
    !job.submitting &&
    r.type === 'xmlhttprequest' &&
    r.initiator === host &&
    [401, 403, 429].includes(r.statusCode)
  )
    job.refused = r.statusCode === 429 ? 'smart_limit' : 'smart_denied';
  if (r.url !== job.target) return;
  if (!job.submitting && r.type === 'main_frame' && r.method === 'GET') job.loaded = r.statusCode;
  if (
    job.submitting &&
    job.request === r.requestId &&
    r.method === 'POST' &&
    r.statusCode >= 200 &&
    r.statusCode < 300
  )
    job.post = true;
}, requests);
chrome.tabs.onRemoved.addListener((id) => {
  const job = sessions.get(id);
  if (job) {
    job.closed = true;
    sessions.delete(id);
    job.port.disconnect();
  }
});
function valid(target) {
  const match =
    /^https:\/\/jobs\.smartrecruiters\.com\/oneclick-ui\/company\/([\w-]+)\/publication\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\?dcr_ci=([\w-]+)$/i.exec(
      target,
    );
  return !!match && match[1] === match[2];
}
async function focus(job) {
  const tab = await chrome.tabs.get(job.id);
  if (tab.url !== job.target) return;
  await chrome.tabs.update(job.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'flowBatch' || !trusted(port.sender)) {
    port.disconnect();
    return;
  }
  let job,
    waiting,
    disconnected = false;
  const ask = (data) =>
    new Promise((resolve, reject) => {
      if (disconnected || waiting) return reject(Error());
      waiting = { resolve, reject };
      port.postMessage(data);
    });
  port.onDisconnect.addListener(() => {
    disconnected = true;
    waiting?.reject(Error());
    if (job && !job.closed) {
      job.closed = true;
      sessions.delete(job.id);
    }
  });
  port.onMessage.addListener(async (message) => {
    if (message.focus) {
      if (job && !job.closed) await focus(job).catch(() => {});
      return;
    }
    if (message.keepAlive) return;
    if (waiting) {
      const prev = waiting;
      waiting = undefined;
      prev.resolve(message);
      return;
    }
    if (job || !valid(message.target) || typeof message.auto !== 'boolean') return;
    job = { port, target: message.target, auto: message.auto };
    let result;
    const previous = opening;
    let release;
    opening = new Promise((resolve) => {
      release = resolve;
    });
    try {
      const ack = await ask({ action: 'start' });
      await previous;
      if (disconnected || !ack.ok) return;
      const tab = await chrome.tabs.create({
        url: 'about:blank',
        windowId: port.sender.tab.windowId,
        active: false,
      });
      if (disconnected) return;
      job.id = tab.id;
      sessions.set(job.id, job);
      job.available = ack.available;
      result = await run(job, ask, release);
    } catch {
      result = { reason: job.submitting ? 'confirmation' : 'chrome_lost', held: !!job.id };
    } finally {
      release();
    }
    if (disconnected) return;
    try {
      await ask({ action: 'finish', ...result });
      if (result.held) return;
      sessions.delete(job.id);
      const tab = await chrome.tabs.get(job.id);
      if (!job.changed && tab.url === job.target && !tab.pendingUrl) await chrome.tabs.remove(job.id);
    } catch {}
    port.disconnect();
  });
});

async function run(job, ask, release) {
  // Wait for the new tab's initial document before navigating. Updating a tab
  // while Chrome is still creating it can leave an unloaded tab after a 200.
  for (let i = 0; ; i++) {
    if (job.closed || i >= 50) return { reason: 'chrome_lost' };
    const tab = await chrome.tabs.get(job.id);
    if (tab.status === 'complete') break;
    await delay(50);
  }
  await chrome.tabs.update(job.id, { url: job.target });
  const fail = (reason) => ({ reason, held: true });
  for (let i = 0; i < 180 && !job.loaded && !job.closed && !job.changed; i++) await delay(100);
  if (job.changed) return fail('destination');
  if (job.loaded === 403 || job.loaded === 401) return { reason: 'smart_denied' };
  if (job.loaded === 429) return { reason: 'smart_limit' };
  if (job.loaded === 404 || job.loaded === 410) return { reason: 'smart_closed' };
  if (!job.loaded || job.loaded < 200 || job.loaded >= 300) return { reason: 'smart_unavailable' };
  const ready = async () => {
    if (job.closed || job.changed) return false;
    const tab = await chrome.tabs.get(job.id);
    return tab.url === job.target && (!tab.pendingUrl || tab.pendingUrl === job.target);
  };
  // A completed HTTP response can precede the tab's final commit.
  for (let i = 0; i < 80 && !job.closed && !job.changed; i++) {
    const tab = await chrome.tabs.get(job.id);
    if (tab.status === 'complete' && tab.url === job.target) break;
    await delay(100);
  }
  if (!(await ready())) return fail('destination');
  const [{ documentId }] = await chrome.scripting.executeScript({
    target: { tabId: job.id },
    files: ['fields.js', 'oneclick.js', 'form.js'],
  });
  if (!documentId) return fail('destination');
  release();
  async function invoke(command, packet = null) {
    if (!(await ready())) throw Error();
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: job.id, documentIds: [documentId] },
      func: (url, command, packet, available) => globalThis.flowForm(url, command, packet, available),
      args: [job.target, command, packet, job.available],
    });
    if (!frame.result) throw Error();
    return frame.result;
  }
  let patience = 60,
    manualUntil = 0,
    nextCheck = 0;
  for (let count = 0; count < 64;) {
    const op = await invoke('inspect');
    if (op.wait) {
      if (--patience <= 0) return fail(op.timeout || 'smart_form');
      await delay(175);
      continue;
    }
    if (op.action === 'manual') {
      if (!job.auto) return fail(op.reason);
      manualUntil ||= Date.now() + 60000;
      if (Date.now() >= manualUntil) return fail(op.reason);
      if (op.layout || Date.now() >= nextCheck) {
        const grant = await ask(op);
        nextCheck = Date.now() + (op.notice ? 3000 : 60000);
        if (grant.apply) {
          const result = await invoke('perform', grant);
          if (!result.ok) return fail(result.reason || op.reason);
          await delay(250);
          continue;
        }
      }
      await delay(300);
      continue;
    }
    nextCheck = 0;
    if (op.action === 'remember' && !job.auto) return fail('smart_consent');
    if (op.reason === 'smart_unavailable' && !count) return { reason: job.refused || op.reason };
    if (op.reason) return fail(op.reason);
    if (op.action === 'submit' && !job.auto) return fail('review');
    if (!(await ready())) return fail('destination');
    const grant = await ask(op);
    if (op.action === 'submit') job.submitting = true;
    const result = await invoke('perform', grant).catch(() => null);
    if (job.submitting) {
      if (result?.reason) return fail('confirmation');
      for (let i = 0; i < 60 && !job.closed; i++) {
        if (job.post && (await ready())) {
          // A native submit replaces the document. While it commits, the old
          // execution context can vanish. Only retry reading the receipt.
          const [frame] = await chrome.scripting
            .executeScript({
              target: { tabId: job.id },
              args: [job.target],
              func: (url) =>
                location.href === url &&
                document.querySelectorAll('input[type=password],iframe[src*="captcha" i],[data-sitekey]')
                  .length === 0 &&
                document.body.innerText
                  .split('\n')
                  .filter((t) =>
                    /^(?:merci pour votre candidature|votre candidature a (?:bien )?été (?:envoyée|enregistrée|transmise)|nous avons (?:bien )?reçu votre candidature|your application has been submitted|we have received your application)[.! ]*$/i.test(
                      t.trim(),
                    ),
                  ).length === 1,
            })
            .catch(() => []);
          if (frame?.result && (await ready())) return { reason: 'confirmed', post: true, receipt: true };
        }
        await delay(200);
      }
      return fail('confirmation');
    }
    if (!result || result.reason) return fail(result?.reason || 'validation');
    count++;
    patience = 60;
    await delay(op.action === 'next' || op.action === 'upload' ? 420 : 75);
  }
  return fail('validation');
}
