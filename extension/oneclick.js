// One instance per verified publication. Also evaluated by Playwright as a
// closure, so no answers or operation handles are stored on the page.
globalThis.createFlowOneClick = function createFlowOneClick() {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => !!el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const compact = (s) => (s || '').trim().replace(/\s+/g, ' ');
  const norm = (s) => compact(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const parent = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host;
  function closest(el, selector) {
    for (let node = el; node; node = parent(node)) if (node.matches(selector)) return node;
  }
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
  // The actual labels are often assigned to slots several shadow roots away.
  function text(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.matches?.('style,script,template,[hidden],input,textarea,select')) return '';
    const children =
      node instanceof HTMLSlotElement
        ? node.assignedNodes({ flatten: true })
        : (node.shadowRoot || node).childNodes;
    return Array.from(children, text).join(' ');
  }
  const done = new Map(),
    recognized = new WeakMap(),
    visited = new Set(),
    decisions = new WeakMap();
  let pending,
    root,
    marker,
    uploaded,
    previous,
    stable,
    submitted = false,
    userMoved = false;
  const stop = (reason) => ({ reason });
  const challenge = '[data-sitekey],iframe[src*="captcha" i],[id*="captcha" i],[class*="captcha" i]';
  const checksum = async (file) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  const inactive = (el) => !!closest(el, '[hidden],[inert],[aria-hidden=true]');
  const disabled = (el) => el.disabled || !!closest(el, '[disabled],[aria-disabled=true]');
  const invalid = (el) => el.validity?.valid === false || !!closest(el, '[aria-invalid=true]');
  const shell = (el) =>
    closest(el, 'spl-checkbox,spl-radio,spl-form-field,oc-question,[role=radiogroup]') || el;
  function labels(el) {
    const names = [el.getAttribute('aria-label'), ...Array.from(el.labels || [], text)];
    for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/)) {
      const node = id && el.getRootNode().getElementById(id);
      if (node) names.push(text(node));
    }
    const host = shell(el);
    if (host !== el) {
      if (host.matches('spl-checkbox,spl-radio')) names.push(text(host));
      else names.push(...all(host, 'label,legend,[slot=label]').map(text));
    }
    return [...new Set(names.map(compact).filter(Boolean))];
  }
  function required(el) {
    return (
      el.required ||
      !!closest(el, '[required],[aria-required=true]') ||
      labels(el).some((s) => /\*|\b(?:obligatoire|required)\b/i.test(s))
    );
  }
  function phoneDigits(s) {
    return s.replace(/[\s.()-]/g, '').match(/^(?:(?:0033|\+33)0?|0)?([1-9]\d{8})$/)?.[1];
  }
  function frenchNumber(block) {
    // Read the displayed prefix, not every country in a hidden popup.
    const buttons = all(block, 'button[role=combobox],[part=trigger],[data-test=country-code]').filter(
      (b) => visible(b) && !inactive(b),
    );
    const hints = buttons.flatMap((b) => [
      text(b),
      b.getAttribute('aria-label'),
      b.getAttribute('title'),
      ...all(b, 'img[alt]').map((i) => i.alt),
    ]);
    const codes = compact(hints.join(' ')).match(/\+\s*\d{1,4}/g) || [];
    if (codes.length) return codes.every((c) => c.replace(/\s+/g, '') === '+33');
    const displayed = all(block, '*').filter(
      (n) =>
        visible(n) &&
        !inactive(n) &&
        !closest(n, '[role=option],[role=listbox]') &&
        !n.children.length &&
        /^\+\s*\d{1,4}$/.test(compact(n.textContent)),
    );
    if (displayed.length) return displayed.every((n) => n.textContent.replace(/\s+/g, '') === '+33');
    return hints.some((s) => norm(s) === 'france');
  }
  function cityName(s) {
    return s.replace(/\s*\(\d{2,3}\)\s*$/, '').trim();
  }
  function matchesCity(label, value) {
    const parts = norm(label).split(/\s*,\s*/);
    const dept = value.match(/\((\d{2,3})\)\s*$/)?.[1];
    if (parts[0] !== norm(cityName(value))) return false;
    if (parts.length === 1) return true;
    if (parts.at(-1) !== 'france' || parts.length > 3) return false;
    if (parts.length === 3 && /^(75|77|78|9[1-5])$/.test(dept)) return /^ile[ -]de[ -]france$/.test(parts[1]);
    return true;
  }
  function cityOptions(block, el) {
    const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')]
      .filter(Boolean)
      .join(' ')
      .split(/\s+/)
      .filter(Boolean);
    const lists = ids.length ? all(document, '[id]').filter((n) => ids.includes(n.id)) : [];
    const selector =
      '[role=option],spl-option,spl-dropdown-option,spl-autocomplete-option,spl-autocomplete-item,spl-menu-item,li';
    const options = new Set([block, ...lists].flatMap((b) => all(b, selector)));
    return [...options].filter(
      (o) =>
        visible(o) &&
        !inactive(o) &&
        !disabled(o) &&
        !closest(o, 'a,form,button:not([type=button])') &&
        !all(o, 'a').length &&
        !all(o, selector).some(visible),
    );
  }
  async function selectCity(el, block, value, valid) {
    for (let i = 0; i < 30; i++) {
      if (!valid() || (el.value && !matchesCity(el.value, value))) return false;
      const matches = cityOptions(block, el).filter((o) => matchesCity(text(o), value));
      if (matches.length > 1) return false;
      if (matches.length === 1) {
        const option = matches[0];
        await wait(120);
        const now = cityOptions(block, el).filter((o) => matchesCity(text(o), value));
        if (!valid() || now.length !== 1 || now[0] !== option || !matchesCity(el.value, value)) continue;
        mark(option);
        option.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }),
        );
        if (valid() && option.isConnected && visible(option)) option.click();
        for (let j = 0; j < 12; j++) {
          await wait(100);
          if (!valid()) return false;
          if (
            matchesCity(el.value, value) &&
            el.getAttribute('aria-expanded') !== 'true' &&
            (!cityOptions(block, el).length || option.getAttribute('aria-selected') === 'true')
          )
            return true;
        }
        return false;
      }
      await wait(100);
    }
    return false;
  }
  function attachment(block) {
    const rendered = all(block, '*').filter((n) => visible(n) && !inactive(n));
    const names = rendered.filter(
      (n) => !n.shadowRoot && !n.children.length && /\.(?:pdf|docx?|rtf)$/i.test(compact(n.textContent)),
    );
    const removable = rendered.some(
      (n) =>
        n.matches('button,[role=button],spl-icon,spl-icon-button') &&
        /supprimer|retirer|remove|delete|trash/i.test(
          [
            text(n),
            ...['title', 'aria-label', 'name', 'icon', 'data-test', 'data-testid'].map((a) =>
              n.getAttribute(a),
            ),
          ].join(' '),
        ),
    );
    const file = names.length === 1 && compact(names[0].textContent) === 'CV.pdf' && names[0];
    const verified =
      file &&
      (removable ||
        closest(
          file,
          'spl-file,spl-file-item,spl-attachment,oc-attachment,[data-test*=uploaded-file],[data-testid*=uploaded-file]',
        ));
    return { present: names.length > 0 || removable, verified };
  }
  function checkUpload(block) {
    if (
      uploaded.changed ||
      !block ||
      block !== uploaded.block ||
      all(block, '[role=alert],[aria-invalid=true]').some(visible)
    )
      return stop('cv_verify');
    const files = all(block, 'input[type=file]').flatMap((e) => Array.from(e.files));
    const chip = attachment(block);
    if (files.length && (files.length !== 1 || files[0] !== uploaded.file)) return stop('conflict');
    if ((!files.length || chip.present) && !chip.verified)
      return Date.now() - uploaded.at < 4000 ? { wait: true } : stop('cv_verify');
    if (!files.length) uploaded.chip = true;
    if (uploaded.chip && !chip.verified) return stop('cv_verify');
  }
  const nav =
    'oc-nav-first-page,oc-nav-second-page,oc-nav-last-page,oc-button[data-test=footer-submit],oc-button[data-testid=footer-submit],oc-button[name=footer-submit],oc-button[data-test=footer-next],oc-button[data-testid=footer-next]';
  function navigation() {
    const buttons = [];
    for (const el of all(root, 'button').filter(visible)) {
      if (
        inactive(el) ||
        !closest(el, nav) ||
        el.form ||
        el.hasAttribute('formaction') ||
        !['button', 'submit'].includes(el.type)
      )
        continue;
      const label =
        norm(text(el)) || norm(text(closest(el, 'oc-button') || el)) || norm(el.getAttribute('aria-label'));
      const next =
        /^(suivant|etape suivante|continuer|continue|next|next step|review application|verifier ma candidature)$/.test(
          label,
        );
      const send =
        /^(envoyer|soumettre|envoyer ma candidature|soumettre ma candidature|submit|submit (?:my )?application)$/.test(
          label,
        );
      if (next || send) buttons.push({ el, action: next ? 'next' : 'submit', label });
    }
    return buttons;
  }
  // Only an explicit trusted decision for this exact required notice can be
  // reused, and only if the user separately enabled reuse for this batch.
  function noticeFor(el) {
    const consent = closest(el, 'oc-consent');
    if (!consent || !required(el) || el.type !== 'checkbox' || disabled(el)) return;
    if (all(consent, 'input[type=checkbox]').filter((n) => required(n) && !inactive(n)).length !== 1) return;
    const label = labels(el).sort((a, b) => b.length - a.length)[0] || '';
    if (
      !/^vous declarez avoir lu et (?:accepte|compris) l['’]avis de confidentialite (?:relati(?:ve|f) aux candidatures )?de [\w &'’./()-]{1,90}\.?\s*\*?$/.test(
        norm(label),
      ) ||
      /sms|texto|futur|opportunit|offres|communaute|vivier|marketing|news|tout selectionner|et que/.test(
        norm(label),
      )
    )
      return;
    const links = all(consent, 'a[href]').filter(
      (a) => visible(a) && /^https:\/\//.test(a.href) && /confidentialite/.test(norm(text(a))),
    );
    if (links.length !== 1) return;
    return JSON.stringify([label, links[0].href]);
  }
  function choice(el) {
    const privacy =
      !!closest(el, 'oc-consent,oc-consent-decisions') ||
      /confidentialite|privacy|consent/.test(norm(labels(el).join(' ')));
    const notice = privacy && noticeFor(el);
    const state = decisions.get(el);
    if (!state) {
      decisions.set(el, {});
      el.addEventListener('click', (event) => {
        if (event.isTrusted) decisions.set(el, { trusted: el.checked, notice: noticeFor(el) });
      });
    }
    if (el.checked) {
      if (state?.trusted && notice && state.notice === notice && !state.saved)
        return { action: 'remember', notice, el };
      if (privacy && !state?.applied && !state?.trusted) return stop('smart_consent');
      if (privacy && (state.applied || state.notice) && (state.applied || state.notice) !== notice)
        return stop('smart_consent');
      return;
    }
    return {
      action: 'manual',
      el,
      reason: privacy ? 'smart_consent' : 'smart_choice',
      notice: notice && !state?.applied && state?.trusted !== false ? notice : undefined,
    };
  }

  function describe(el) {
    const attrs = [
      el.name,
      el.id,
      el.placeholder,
      el.autocomplete,
      el.getAttribute('formcontrolname'),
      ...labels(el),
    ].filter(Boolean);
    if (
      !['text', 'url', 'email', 'tel', 'textarea', 'date', 'select-one'].includes(el.type) ||
      !attrs.length ||
      attrs.length > 18 ||
      attrs.some((s) => s.length > 110)
    )
      return;
    return { type: el.type, attrs };
  }
  function inspect(url, available) {
    if (submitted || location.href !== url || window.top !== window) return stop('destination');
    if (userMoved) return stop('smart_step');
    const forms = all(document, 'oc-oneclick-form');
    if (!forms.length && !root) return { native: true };
    if (all(document, challenge).length) return stop('captcha');
    if (all(document, 'input[type=password]').length) return stop('login');
    if (forms.length !== 1 || (root && forms[0] !== root)) return stop('ambiguous');
    if (!root) {
      root = forms[0];
      root.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted && event.composedPath().some((n) => n.matches?.(nav))) userMoved = true;
        },
        true,
      );
    }
    if (all(root, 'spl-empty-state').some(visible)) return stop('smart_unavailable');
    if (all(root, 'iframe,form').length) return stop('ambiguous');
    if (all(root, '[aria-busy=true],[role=progressbar]').some(visible)) return { wait: true };
    if (
      /merci pour votre candidature|your application has been submitted|we have received your application|votre candidature a (bien )?ete|nous avons (bien )?recu votre candidature/.test(
        norm(document.body.innerText),
      )
    )
      return stop('confirmation');
    const controls = all(root, 'input:not([type=hidden]),textarea,select').filter(
      (el) =>
        !inactive(el) &&
        (visible(el) || (el.matches('input[type=checkbox],input[type=radio]') && visible(shell(el)))),
    );
    const buttons = navigation();
    const signature = JSON.stringify([
      buttons.map((b) => b.label),
      controls.map((el) => [el.id, el.name, el.type, labels(el)]),
    ]);
    if (previous) {
      if (!buttons.length || signature === previous) {
        if (all(root, '[aria-invalid=true],[role=alert]').some(visible)) return stop('smart_required');
        return { wait: true, timeout: 'smart_step' };
      }
      if (visited.has(signature)) return stop('smart_step');
      if (!settled(signature)) return { wait: true, timeout: 'smart_step' };
      previous = undefined;
      // The first page was verified immediately before Next. A subsequent
      // page can unmount its controls, but must never trigger a second upload.
      for (const el of done.keys()) if (!controls.includes(el)) done.delete(el);
    }
    const firstPage = !visited.size;
    const blocks = all(root, 'oc-resume-upload').filter((b) => !inactive(b));
    if (blocks.length > 1) return stop('ambiguous');
    const resume = blocks[0];
    if (uploaded && (firstPage || resume)) {
      const error = checkUpload(resume);
      if (error) return error;
    }
    let issue;
    for (const [el, state] of done) {
      if (!controls.includes(el)) return stop('conflict');
      if (state.issue) {
        if (
          !state.corrected ||
          el.matches(':focus') ||
          !el.value.trim() ||
          invalid(el) ||
          el.getAttribute('aria-expanded') === 'true'
        ) {
          issue ??= { action: 'manual', el, reason: state.issue };
          continue;
        }
        state.value = el.value;
        state.issue = undefined;
      }
      if (!state.matches()) return stop('conflict');
      if (invalid(el)) issue ??= { action: 'manual', el, reason: 'smart_required' };
    }
    const known = new Set();
    if (firstPage) {
      for (const [field, section, selector, must] of [
        ['first', 'oc-personal-information', 'input#first-name-input[type=text]', true],
        ['last', 'oc-personal-information', 'input#last-name-input[type=text]', true],
        ['email', 'oc-personal-information', 'input#email-input[type=email]', true],
        ['email', 'oc-personal-information', 'input#confirm-email-input[type=email]'],
        ['phone', 'oc-phone-number', 'input[type=tel]'],
        ['linkedin', 'oc-web', 'input#linkedin-input:is([type=text],[type=url])'],
        ['letter', 'oc-hiring-manager-message', 'textarea#hiring-manager-message-input', true],
        ['city', 'oc-location-autocomplete', 'input[role=combobox]'],
      ]) {
        const sections = all(root, section);
        if (sections.length > 1) return stop('ambiguous');
        const block = sections[0];
        const elements = block ? all(block, selector).filter((el) => !inactive(el)) : [];
        if (elements.length > 1) return stop('ambiguous');
        const el = elements[0];
        if (!el && must) return { wait: true };
        if (!el || !available.includes(field)) continue;
        known.add(el);
        if (done.has(el)) continue;
        if (el.form || disabled(el) || el.readOnly || !visible(el)) return stop('validation');
        return { field, el, block, action: 'fill' };
      }
      if (!uploaded) {
        const files = resume ? all(resume, 'input[type=file]') : [];
        if (!files.length) return { wait: true, timeout: 'cv_verify' };
        if (files.length !== 1) return stop('ambiguous');
        const el = files[0];
        if (
          !available.includes('cv') ||
          el.form ||
          disabled(el) ||
          el.files.length ||
          attachment(resume).present
        )
          return stop('cv_verify');
        return { field: 'cv', el, block: resume, action: 'upload' };
      }
      for (const field of ['first', 'last', 'email', 'letter']) {
        if (![...done.values()].some((d) => d.field === field)) return stop('validation');
      }
    }
    const choices = [];
    for (const el of controls) {
      if (known.has(el) || done.has(el) || disabled(el)) continue;
      if (el.type === 'file') {
        if (closest(el, 'oc-resume-upload')) continue;
        if (!required(el) && !el.files.length && closest(el, 'oc-avatar,oc-apply-with-resume')) continue;
        return stop('smart_review');
      }
      if (['checkbox', 'radio'].includes(el.type)) {
        if (
          el.type === 'radio' &&
          el.name &&
          controls.some((n) => n.type === 'radio' && n.name === el.name && n.checked)
        )
          continue;
        if (required(el) || invalid(el)) choices.push(el);
        else if (el.checked && closest(el, 'oc-consent,oc-consent-decisions')) return stop('smart_consent');
        continue;
      }
      if (!required(el) && !invalid(el) && closest(el, 'oc-phone-number,oc-web')) continue;
      if (
        !el.value &&
        !el.readOnly &&
        !closest(el, 'oc-consent,oc-consent-decisions') &&
        el.getAttribute('role') !== 'combobox'
      ) {
        const descriptor = describe(el);
        if (descriptor) {
          const saved = recognized.get(el);
          if (saved?.signature !== JSON.stringify(descriptor)) return { action: 'identify', el, descriptor };
          if (!['cv', 'cover', 'letter'].includes(saved.key) && available.includes(saved.key))
            return { action: 'fill', field: saved.key, el, descriptor };
        }
      }
      if (
        invalid(el) ||
        (required(el) && (!el.value.trim() || (el === waitingFor && el.matches(':focus:not(select)'))))
      )
        issue ??= { action: 'manual', el, reason: 'smart_required' };
    }
    for (const el of all(
      root,
      '[role=checkbox],[role=radio],[role=switch],[role=combobox],[contenteditable=true],spl-checkbox',
    )) {
      if (
        !visible(el) ||
        inactive(el) ||
        disabled(el) ||
        controls.includes(el) ||
        all(el, 'input,select').some((e) => controls.includes(e))
      )
        continue;
      const answered =
        el.getAttribute('aria-checked') === 'true' ||
        (el.matches('[contenteditable=true]') && !!compact(text(el))) ||
        (el.getAttribute('role') === 'combobox' && !!el.getAttribute('aria-valuetext'));
      if (invalid(el) || (required(el) && !answered))
        issue ??= {
          action: 'manual',
          el,
          reason: closest(el, 'oc-consent,oc-consent-decisions') ? 'smart_consent' : 'smart_required',
        };
    }
    for (const el of choices) {
      const result = choice(el);
      if (result) issue ??= result;
    }
    if (issue) {
      stable = undefined;
      return buttons.length === 1 ? issue : stop(issue.reason || 'smart_review');
    }
    if (!buttons.length) return { wait: true, timeout: 'smart_review' };
    if (buttons.length !== 1) return stop('ambiguous');
    const button = buttons[0];
    if (visited.has(signature) || (button.action === 'next' && visited.size >= 7)) return stop('smart_step');
    if (
      all(root, '[aria-invalid=true],[role=alert]').some(
        (n) => visible(n) && !inactive(n) && (n.hasAttribute('aria-invalid') || compact(text(n))),
      )
    )
      return stop('smart_required');
    if (disabled(button.el)) return { wait: true, timeout: 'smart_required' };
    if (!settled(signature)) return { wait: true, timeout: 'smart_step' };
    return { ...button, signature };
  }
  function settled(signature) {
    if (stable?.signature !== signature) stable = { signature, at: Date.now() };
    return Date.now() - stable.at >= 450;
  }
  function mark(el) {
    if (!visible(el)) return;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    marker?.remove();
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

  async function fill(item, value, valid) {
    const { el, block, field } = item;
    const select = el instanceof HTMLSelectElement;
    const city = field === 'city' && !!block;
    const phone = field === 'phone' && !!block;
    let expected = field === 'city' ? cityName(value) : value;
    if (phone) expected = phoneDigits(value);
    function review(reason) {
      const state = { field, issue: reason, matches: () => el.value === state.value };
      done.set(el, state);
      for (const type of ['change', 'input'])
        el.addEventListener(type, (event) => {
          if (event.isTrusted) state.corrected = true;
        });
      return { ok: true };
    }
    if (phone && (!expected || !frenchNumber(block))) return review('smart_phone');
    if (select) {
      const options = [...el.options].filter(
        (o) =>
          !o.disabled &&
          o.value &&
          (field === 'city' ? matchesCity(o.text, value) : norm(o.text) === norm(expected)),
      );
      if (options.length !== 1) return review('smart_required');
      expected = options[0].value;
    }
    const matches = () =>
      phone
        ? frenchNumber(block) && phoneDigits(el.value) === expected
        : city
          ? matchesCity(el.value, value) && el.getAttribute('aria-expanded') !== 'true'
          : select
            ? el.value === expected
            : compact(el.value) === compact(expected);
    if (!expected || (el.maxLength >= 0 && expected.length > el.maxLength)) return stop('validation');
    if (el.value && !matches() && !(city && matchesCity(el.value, value))) return stop('conflict');
    if (!el.value || city) {
      const proto = select
        ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      const write = (s, data) => {
        setter.call(el, s);
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data }),
        );
      };
      const before = el.value;
      el.focus();
      if (
        !valid() ||
        el.value !== before ||
        disabled(el) ||
        el.readOnly ||
        (item.descriptor && JSON.stringify(describe(el)) !== JSON.stringify(item.descriptor))
      )
        return stop('conflict');
      write(expected, expected);
      if (city && !(await selectCity(el, block, value, valid))) {
        el.blur();
        return review('smart_city');
      }
      if (!valid()) return stop('conflict');
      if (!city) el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      el.blur();
      if (phone) {
        await wait(140);
        if (!valid()) return stop('conflict');
        if (!el.value && frenchNumber(block)) {
          el.focus();
          for (const digit of expected) {
            if (!valid()) return stop('conflict');
            write(el.value + digit, digit);
            await wait(35);
          }
          el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
          el.blur();
          await wait(140);
        }
        if (!matches() || invalid(el)) return review('smart_phone');
      }
    }
    if (!matches()) return city ? review('smart_city') : stop('conflict');
    done.set(el, { field, matches });
    return { ok: true };
  }
  let waitingFor;
  return async ({ url, available, command, packet }) => {
    const item = inspect(url, available);
    if (item.native) return item;
    if (command === 'inspect') {
      pending = item;
      if (!item.el) return item;
      if (item.action === 'identify') return { action: 'identify', descriptor: item.descriptor };
      const { action, field, reason } = item;
      const notice = item.notice ? await checksum(new Blob([item.notice])) : undefined;
      if (action === 'manual' && waitingFor === item.el) return { action, reason, notice };
      waitingFor = action === 'manual' ? item.el : undefined;
      marker?.remove();
      const layout = mark(visible(item.el) ? item.el : shell(item.el));
      return { action, field, reason, notice, layout };
    }
    const old = pending;
    pending = undefined;
    marker?.remove();
    if (item.reason && !item.el) return item;
    if (
      command !== 'perform' ||
      !old?.el ||
      old.el !== item.el ||
      old.field !== item.field ||
      old.action !== item.action ||
      old.signature !== item.signature ||
      old.notice !== item.notice ||
      JSON.stringify(old.descriptor) !== JSON.stringify(item.descriptor)
    )
      return stop('conflict');
    const { el, block, action } = item;
    const valid = () =>
      location.href === url &&
      el.isConnected &&
      root.isConnected &&
      !userMoved &&
      !all(document, challenge + ',input[type=password]').length;
    if (!valid()) return stop('destination');
    if (action === 'identify') {
      if (typeof packet?.key !== 'string') return stop('validation');
      recognized.set(el, { signature: JSON.stringify(item.descriptor), key: packet.key });
      return { ok: true };
    }
    if (action === 'remember') {
      if (!packet?.ok || !item.notice || !el.checked || !decisions.get(el)?.trusted)
        return stop('smart_consent');
      decisions.get(el).saved = true;
      return { ok: true };
    }
    if (action === 'manual') {
      if (!packet?.apply || !item.notice || el.checked || disabled(el)) return stop('smart_consent');
      decisions.get(el).applied = item.notice;
      el.click();
      return el.checked ? { ok: true } : stop('smart_consent');
    }
    if (action === 'next' || action === 'submit') {
      if (packet?.ok !== true || !uploaded) return stop('validation');
      if (action === 'next') {
        previous = item.signature;
        visited.add(previous);
        stable = undefined;
      } else submitted = true;
      el.click();
      return { ok: true };
    }
    if (!packet?.value) return stop('validation');
    if (action === 'upload') {
      const file = new File([Uint8Array.from(atob(packet.value), (c) => c.charCodeAt(0))], 'CV.pdf', {
        type: 'application/pdf',
      });
      if ((await checksum(file)) !== packet.digest || !valid() || inspect(url, available).el !== el)
        return stop('conflict');
      const data = new DataTransfer();
      data.items.add(file);
      el.files = data.files;
      if (
        el.files.length !== 1 ||
        (await checksum(el.files[0])) !== packet.digest ||
        !valid() ||
        el.files[0] !== file
      )
        return stop('conflict');
      uploaded = { file, block, at: Date.now() };
      for (const event of ['change', 'input', 'drop']) {
        block.addEventListener(
          event,
          (e) => {
            if (e.isTrusted) uploaded.changed = true;
          },
          true,
        );
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      if (el.isConnected) el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true };
    }
    return fill(item, packet.value, valid);
  };
};
