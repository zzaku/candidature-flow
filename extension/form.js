// Isolated world in the exact top document selected by the extension worker.
// The worker receives only field categories, coarse rectangles and stop reasons.
(() => {
  const normalize = (v) => v.trim().toLowerCase().replace(/\s+/g, ' ');
  const visible = (e) => !!e.getClientRects().length && getComputedStyle(e).visibility === 'visible';
  const stop = (reason) => ({ reason });
  const nextLabel =
    /^(suivant|étape suivante|continuer|continue|next|next step|review application|vérifier ma candidature)$/i;
  const sendLabel =
    /^(envoyer ma candidature|soumettre ma candidature|submit application|submit my application)$/i;
  const challenge = '[data-sitekey],iframe[src*="captcha" i],[id*="captcha" i],[class*="captcha" i]';
  const notice =
    /merci pour votre candidature|your application has been submitted|we have received your application|votre candidature a (bien )?été|nous avons (bien )?reçu votre candidature/i;
  const controls = 'input:not([type=hidden],[type=button],[type=submit],[type=reset]),textarea,select';
  const submitted = new Set(),
    verified = new Map(),
    visited = new Set();
  let pending,
    previous,
    done = false,
    marker;
  const checksum = async (file) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  const recognized = new WeakMap();
  function attributes(el) {
    const attrs = [
      el.name,
      el.id,
      el.placeholder,
      el.autocomplete,
      el.getAttribute('aria-label'),
      el.getAttribute('formcontrolname'),
      el.getAttribute('data-testid'),
      ...(el.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent),
      ...Array.from(el.labels || [], (l) => l.innerText),
    ];
    return attrs.filter(Boolean);
  }
  function classify(el) {
    const attrs = attributes(el);
    const saved = recognized.get(el);
    return saved?.signature === JSON.stringify(attrs)
      ? saved.key
      : globalThis.classifyFlowField(attrs, el.type);
  }
  function mark(el) {
    marker?.remove();
    if (!visible(el)) return;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(990, Math.round(((r.left + r.width / 2) * 1000) / innerWidth)));
    const y = Math.max(0, Math.min(990, Math.round(((r.top + r.height / 2) * 1000) / innerHeight)));
    marker = document.createElement('div');
    marker.inert = true;
    marker.setAttribute('aria-hidden', 'true');
    marker.style.cssText =
      'pointer-events:none;position:fixed;z-index:2147483647;width:19px;height:24px;background:#3656d9;clip-path:polygon(0 0,100% 59%,54% 60%,28% 100%);left:' +
      x / 10 +
      '%;top:' +
      y / 10 +
      '%';
    document.documentElement.append(marker);
    const arrow = marker;
    setTimeout(() => arrow.remove(), 1200);
    return { target: [x, y, 10, 10], controls: [] };
  }
  async function inspect(url) {
    if (window.top !== window || location.href !== url || done) return stop('destination');
    if (document.querySelector(challenge)) return stop('captcha');
    if (document.querySelector('input[type=password]')) return stop('login');
    if (notice.test(document.body.innerText)) return stop('confirmation');
    const forms = [...document.forms].filter(
      (f) =>
        !f.closest('nav,header,[role=search]') &&
        [...f.querySelectorAll(controls)].some((el) => el.type === 'file' || visible(el)),
    );
    if (forms.length > 1) return stop('ambiguous');
    const form = forms[0];
    if (!form || form.querySelector('[aria-busy=true],progress:not([value]),[role=progressbar]'))
      return { wait: true };
    if (form.action !== url || (form.target && form.target !== '_self') || form.querySelector('iframe'))
      return stop('destination');
    if ([...form.elements].some((e) => !form.contains(e))) return stop('ambiguous');
    const fields = [...form.querySelectorAll(controls)].filter(
      (e) => !e.disabled && (visible(e) || e.type === 'file'),
    );
    const buttons = [...form.querySelectorAll('button,input[type=submit],input[type=button]')].filter(
      visible,
    );
    const title = (e) => normalize(e.innerText || e.value || '');
    const signature = JSON.stringify([
      fields.map((el) => [el.name, el.id, el.type, classify(el)]),
      buttons.map(title),
    ]);
    if (previous === signature) return { wait: true };
    if (visited.has(signature)) return stop('ambiguous');
    const seen = new Set(),
      proof = new Set(submitted);
    let candidate,
      block = false;
    for (const el of fields) {
      if (el.form !== form) return stop('ambiguous');
      const field = classify(el);
      if (
        ['optional', 'unknown'].includes(field) &&
        ['text', 'url', 'email', 'tel', 'textarea', 'date', 'select-one'].includes(el.type)
      ) {
        const attrs = attributes(el);
        if (
          recognized.get(el)?.signature !== JSON.stringify(attrs) &&
          attrs.length <= 18 &&
          attrs.every((x) => x.length <= 110)
        )
          return { el, action: 'identify', signature, descriptor: { attrs, type: el.type } };
      }
      if (field === 'optional' && !el.required && el.getAttribute('aria-required') !== 'true') continue;
      if (['sensitive', 'unknown', 'optional'].includes(field)) {
        block = true;
        continue;
      }
      if (seen.has(field) && !(field === 'email' && /confirm|verif/i.test(el.id + ' ' + el.name)))
        return stop('ambiguous');
      seen.add(field);
      const known = verified.get(el);
      if (known) {
        if (known.field !== field || el.value !== known.value) return stop('conflict');
        if (el.type === 'file' && (el.files.length !== 1 || (await checksum(el.files[0])) !== known.digest))
          return stop('conflict');
        proof.add(field);
      } else if (!candidate) {
        if (el.type === 'file' && el.files.length) return stop('conflict');
        candidate = { action: el.type === 'file' ? 'upload' : 'fill', el, field, signature };
      }
    }
    if (candidate) return candidate;
    if (
      block ||
      !form.checkValidity() ||
      document.querySelector('[aria-invalid=true],[role=alert]:not(:empty)') ||
      form.querySelector(
        'input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch],[contenteditable=true]',
      )
    )
      return stop('validation');
    const relevant = buttons.filter(
      (b) => nextLabel.test(title(b)) || sendLabel.test(title(b)) || b.type === 'submit',
    );
    if (relevant.length !== 1) return stop('ambiguous');
    const el = relevant[0];
    if (
      el.form !== form ||
      el.disabled ||
      el.getAttribute('aria-disabled') === 'true' ||
      el.hasAttribute('formaction') ||
      el.hasAttribute('formtarget') ||
      el.hasAttribute('formmethod') ||
      el.formNoValidate ||
      form.noValidate
    )
      return stop('validation');
    if (!seen.size) return stop('validation');
    if (nextLabel.test(title(el)) && el.type === 'button' && visited.size < 7)
      return { el, action: 'next', signature, seen };
    if (!sendLabel.test(title(el)) || el.type !== 'submit' || form.method !== 'post')
      return stop('validation');
    if (
      !proof.has('email') ||
      !proof.has('cv') ||
      (!proof.has('cover') && !proof.has('letter')) ||
      (!proof.has('name') && !(proof.has('first') && proof.has('last')))
    )
      return stop('validation');
    return { el, action: 'submit', signature };
  }
  function events(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  }
  async function perform(url, item, packet) {
    const { el, action, field } = item;
    if (!el.isConnected || location.href !== url || document.querySelector(challenge))
      return stop('destination');
    if (action === 'identify') {
      if (typeof packet.key !== 'string') return stop('validation');
      recognized.set(el, { signature: JSON.stringify(item.descriptor.attrs), key: packet.key });
      return { ok: true };
    }
    if (action === 'next' || action === 'submit') {
      if (packet.ok !== true) return stop('validation');
      if (action === 'next') {
        for (const field of item.seen) submitted.add(field);
        visited.add(item.signature);
        previous = item.signature;
      } else done = true;
      el.click();
      return { ok: true };
    }
    const value = packet.value;
    if (!value) return stop('validation');
    if (action === 'upload') {
      const file = new File(
        [Uint8Array.from(atob(value), (c) => c.charCodeAt(0))],
        field === 'cv' ? 'CV.pdf' : 'Lettre.pdf',
        { type: 'application/pdf' },
      );
      if (
        (await checksum(file)) !== packet.digest ||
        !el.isConnected ||
        el.files.length ||
        location.href !== url ||
        document.querySelector(challenge)
      )
        return stop('conflict');
      const data = new DataTransfer();
      data.items.add(file);
      el.files = data.files;
      events(el);
      if (el.files.length !== 1 || (await checksum(el.files[0])) !== packet.digest) return stop('conflict');
      verified.set(el, { field, value: el.value, digest: packet.digest });
      return { ok: true };
    }
    const select = el instanceof HTMLSelectElement;
    const options = select
      ? [...el.options].filter((o) => !o.disabled && normalize(o.text) === normalize(value))
      : [];
    if (select && options.length !== 1) return stop('validation');
    const expected = select ? options[0].value : value;
    const same = () =>
      field === 'phone'
        ? el.value.replace(/[ .()-]/g, '') === expected.replace(/[ .()-]/g, '')
        : normalize(el.value) === normalize(expected);
    if (!el.value) {
      if (el.readOnly || (el.maxLength >= 0 && expected.length > el.maxLength)) return stop('validation');
      const prototype = select
        ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, expected);
      events(el);
      if (field === 'city' && el.getAttribute('role') === 'combobox') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const list = document.getElementById(el.getAttribute('aria-controls'));
        const matches = [...(list?.querySelectorAll('[role=option]') || [])].filter(
          (o) => visible(o) && normalize(o.innerText) === normalize(value),
        );
        if (location.href !== url || matches.length !== 1 || document.querySelector(challenge))
          return stop('validation');
        matches[0].click();
      }
    }
    if (!same()) return stop('conflict');
    verified.set(el, { field, value: el.value });
    return { ok: true };
  }
  const component = globalThis.createFlowOneClick();
  globalThis.flowForm = async (url, command, packet, available) => {
    const step = await component({ url, command, packet, available });
    if (!step.native) return step;
    const item = await inspect(url);
    if (command === 'inspect') {
      pending = item;
      if (!item.el) return item;
      if (item.action === 'identify') return { action: item.action, descriptor: item.descriptor };
      return { action: item.action, field: item.field, layout: mark(item.el) };
    }
    const original = pending;
    pending = undefined;
    marker?.remove();
    if (
      command !== 'perform' ||
      !original?.el ||
      item.el !== original.el ||
      item.field !== original.field ||
      item.action !== original.action ||
      JSON.stringify(item.descriptor) !== JSON.stringify(original.descriptor) ||
      item.signature !== original.signature
    )
      return stop('conflict');
    return perform(url, item, packet);
  };
})();
