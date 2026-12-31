// One instance per verified publication. Also evaluated by Playwright as a
// closure, so no answers or operation handles are stored on the page.
globalThis.createFlowOneClick = function createFlowOneClick() {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => !!el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  function all(container, selector) {
    const matches = [];
    function visit(node) {
      for (const child of node.children) {
        if (child.matches(selector)) matches.push(child);
        if (child.shadowRoot) visit(child.shadowRoot);
        visit(child);
      }
    }
    if (container.shadowRoot) visit(container.shadowRoot);
    visit(container);
    return matches;
  }
  const done = new Map();
  let pending,
    root,
    marker,
    uploaded,
    review,
    submitted = false;
  const stop = (reason) => ({ reason });
  const challenge = '[data-sitekey],iframe[src*="captcha" i],[id*="captcha" i],[class*="captcha" i]';
  const checksum = async (file) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  function inspect(url, available) {
    if (submitted || location.href !== url || window.top !== window) return stop('destination');
    const forms = all(document, 'oc-oneclick-form');
    if (!forms.length && !root) return { native: true };
    if (all(document, challenge).length) return stop('captcha');
    if (all(document, 'input[type=password]').length) return stop('login');
    if (forms.length !== 1 || (root && forms[0] !== root)) return stop('ambiguous');
    root = forms[0];
    if (all(root, 'spl-empty-state').some(visible)) return stop('smart_unavailable');
    if (all(root, 'iframe,form').length) return stop('ambiguous');
    if (all(root, '[aria-busy=true],[role=progressbar]').some(visible)) return { wait: true };
    const controls = [];
    // The top drop zone starts a separate CV parsing flow. Only the dedicated
    // resume slot is allowed, never the avatar or the external providers.
    for (const [field, section, selector, required] of [
      ['first', 'oc-personal-information', 'input#first-name-input[type=text]', true],
      ['last', 'oc-personal-information', 'input#last-name-input[type=text]', true],
      ['email', 'oc-personal-information', 'input#email-input[type=email]', true],
      ['email', 'oc-personal-information', 'input#confirm-email-input[type=email]'],
      ['phone', 'oc-phone-number', 'input[type=tel]'],
      ['linkedin', 'oc-web', 'input#linkedin-input:is([type=text],[type=url])'],
      ['letter', 'oc-hiring-manager-message', 'textarea#hiring-manager-message-input', true],
      ['city', 'oc-location-autocomplete', 'input[role=combobox]'],
      ['cv', 'oc-resume-upload', 'input[type=file]', true],
    ]) {
      const blocks = all(root, section);
      if (blocks.length > 1) return stop('ambiguous');
      const elements = blocks.length ? all(blocks[0], selector) : [];
      if (elements.length > 1) return stop('ambiguous');
      const el = elements[0];
      if (!el && required) return { wait: true };
      if (!el || !available.includes(field)) continue;
      if (el.form || el.disabled || el.readOnly || (field !== 'cv' && !visible(el)))
        return stop('validation');
      controls.push({ field, el, block: blocks[0], action: field === 'cv' ? 'upload' : 'fill' });
    }
    for (const [el, value] of done) {
      if (!controls.some((c) => c.el === el) || el.value !== value) return stop('conflict');
    }
    const next = controls.find((c) => !done.has(c.el));
    if (next) return next;
    if (review) return stop(review);
    if (all(root, 'oc-consent-decisions,oc-consent input[type=checkbox]').length)
      return stop('smart_consent');
    if (
      all(
        root,
        'oc-consent,[role=checkbox],[role=radio],[role=switch],[aria-invalid=true],[contenteditable=true],input[type=checkbox],input[type=radio]',
      ).length
    )
      return stop('validation');
    const slots = all(root, 'oc-avatar,oc-apply-with-resume').flatMap((node) =>
      all(node, 'input[type=file]'),
    );
    for (const el of all(root, 'input,textarea,select')) {
      if (done.has(el)) {
        if (!el.validity.valid || (el.type === 'file' && (el.files.length !== 1 || el.files[0] !== uploaded)))
          return stop('validation');
      } else if (!slots.includes(el) || el.files.length || el.required) return stop('smart_review');
    }
    const proof = new Set(controls.filter((c) => c.el.value.trim()).map((c) => c.field));
    if (!['first', 'last', 'email', 'cv', 'letter'].every((k) => proof.has(k))) return stop('validation');
    const footer = all(root, 'oc-button[data-test=footer-submit],oc-button[data-testid=footer-submit]');
    if (footer.length !== 1) return stop('smart_review');
    const buttons = all(footer[0], 'button').filter(visible);
    if (buttons.length !== 1) return stop('ambiguous');
    const el = buttons[0];
    const label = norm(footer[0].textContent || el.innerText || '');
    if (
      el.type !== 'button' ||
      el.form ||
      el.disabled ||
      el.hasAttribute('formaction') ||
      el.getAttribute('aria-disabled') === 'true' ||
      !/^(?:envoyer ma candidature|soumettre ma candidature|submit (?:my )?application)$/.test(label)
    )
      return stop('smart_review');
    if (
      /merci pour votre candidature|your application has been submitted|we have received your application/i.test(
        document.body.innerText,
      )
    )
      return stop('confirmation');
    return { action: 'submit', el };
  }
  function mark(el) {
    if (!visible(el)) return;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(990, Math.round((1000 * (r.x + r.width / 2)) / innerWidth)));
    const y = Math.max(0, Math.min(990, Math.round((1000 * (r.y + r.height / 2)) / innerHeight)));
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
  return async ({ url, available, command, packet }) => {
    const item = inspect(url, available);
    if (item.native) return item;
    marker?.remove();
    if (command === 'inspect') {
      pending = item;
      if (!item.el) return item;
      return { action: item.action, field: item.field, layout: mark(item.el) };
    }
    const old = pending;
    pending = undefined;
    if (item.reason) return item;
    if (
      command !== 'perform' ||
      !old?.el ||
      old.el !== item.el ||
      old.field !== item.field ||
      old.action !== item.action
    )
      return stop('conflict');
    if (item.action === 'submit') {
      if (packet?.ok !== true) return stop('validation');
      submitted = true;
      item.el.click();
      return { ok: true };
    }
    if (!packet?.value) return stop('validation');
    const { el, block, field } = item;
    const valid = () =>
      location.href === url &&
      el.isConnected &&
      root.isConnected &&
      !all(document, challenge + ',input[type=password]').length;
    const event = (type) => el.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    if (field === 'cv') {
      if (el.files.length || el.value) return stop('conflict');
      const file = new File([Uint8Array.from(atob(packet.value), (c) => c.charCodeAt(0))], 'CV.pdf', {
        type: 'application/pdf',
      });
      if (
        (await checksum(file)) !== packet.digest ||
        !valid() ||
        el.files.length ||
        inspect(url, available).el !== el
      )
        return stop('conflict');
      const data = new DataTransfer();
      data.items.add(file);
      el.files = data.files;
      uploaded = el.files[0];
      event('input');
      event('change');
      if (el.files.length !== 1 || (await checksum(el.files[0])) !== packet.digest) return stop('conflict');
    } else {
      let value = packet.value;
      if (field === 'phone') {
        const digits = value.replace(/[ .()-]/g, '').match(/^(?:0|0033|\+33)([1-9]\d{8})$/);
        const france = all(block, '[role=combobox]').some(
          (b) => b.textContent.includes('+33') || all(b, 'img[alt=France]').length,
        );
        if (!france || !digits) {
          review = 'validation';
          done.set(el, el.value);
          return { ok: true };
        }
        value = digits[1];
      }
      if (field === 'city') value = value.replace(/\s*\(\d{2}\)\s*$/, '').trim();
      const same = () =>
        field === 'phone'
          ? el.value.replace(/[ .()-]/g, '').replace(/^0/, '') === value
          : norm(el.value) === norm(value);
      if (!value || (el.maxLength >= 0 && value.length > el.maxLength)) return stop('validation');
      if (el.value && !same()) return stop('conflict');
      if (!el.value) {
        el.focus();
        if (!valid() || el.value || inspect(url, available).el !== el) return stop('conflict');
        const proto =
          el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        event('input');
        if (field === 'city') {
          for (let i = 0; i < 12 && !all(block, '[role=option]').some(visible); i++) await wait(125);
          const matches = all(block, '[role=option]').filter(
            (o) => visible(o) && [norm(value), norm(value) + ', france'].includes(norm(o.innerText)),
          );
          if (!valid() || !same()) return stop('conflict');
          if (matches.length === 1 && !matches[0].closest('a,button,form')) matches[0].click();
          else review = 'smart_city';
        }
        event('change');
        el.blur();
      }
      if (
        !same() &&
        !(field === 'city' && (review === 'smart_city' || norm(el.value) === norm(value) + ', france'))
      )
        return stop('conflict');
    }
    done.set(el, el.value);
    return { ok: true };
  };
};
