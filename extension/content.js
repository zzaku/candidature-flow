(() => {
  if (window.__candidatureFlowInstalled) return;
  window.__candidatureFlowInstalled = true;

  const normalize = (value) =>
    (value || '')
      .toString()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const words = (element) => {
    const id = element.id
      ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)?.innerText || ''
      : '';
    const parentLabel = element.closest('label')?.innerText || '';

    return normalize(
      [
        element.getAttribute('aria-label'),
        element.getAttribute('placeholder'),
        element.getAttribute('name'),
        element.id,
        element.getAttribute('autocomplete'),
        id,
        parentLabel,
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const setValue = (element, value) => {
    if (!value || element.disabled || element.readOnly) return false;
    const current = (element.value || '').trim();
    if (current) return false;
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : element instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (setter) setter.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'CANDIDATURE_FLOW_FILL') return;
    const profile = message.profile || {};
    const letter = message.letter || '';
    const parts = (profile.name || '').trim().split(/\s+/);
    const firstName = parts.shift() || '';
    const lastName = parts.join(' ');
    let filled = 0;

    const manual = [];
    const supplied = new Set();
    const fields = [
      ...document.querySelectorAll(
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select',
      ),
    ];
    for (const element of fields) {
      if (
        element.disabled ||
        element.readOnly ||
        element.value ||
        !element.getClientRects().length ||
        getComputedStyle(element).visibility !== 'visible'
      )
        continue;
      const descriptor = words(element);
      if (
        /captcha|consent|agree|salary|salaire|visa|autorisation|password|mot de passe|engagement|reference|emergency|manager|supervisor/.test(
          descriptor,
        ) ||
        ['checkbox', 'radio', 'password'].includes(element.type)
      ) {
        manual.push('validation');
        continue;
      }
      if (element.type === 'file') {
        const cv = /\bcv\b|resume|curriculum/.test(descriptor);
        const cover = /cover.?letter|motivation/.test(descriptor);
        const key = cv ? 'cv' : 'cover';
        const data = message[key];
        if (cv === cover || !data || supplied.has(key)) {
          manual.push('document');
          continue;
        }
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], key + '.pdf', {
            type: 'application/pdf',
          }),
        );
        element.files = transfer.files;
        element.dispatchEvent(new Event('change', { bubbles: true }));
        supplied.add(key);
        filled++;
        continue;
      }
      if (!['text', 'email', 'tel', 'textarea', 'search'].includes(element.type)) continue;
      if (!descriptor) continue;
      let value = '';
      if (/e-?mail|courriel/.test(descriptor)) value = profile.email;
      else if (/telephone|phone|mobile|tel\b/.test(descriptor)) value = profile.phone;
      else if (/first.?name|given.?name|prenom/.test(descriptor)) value = firstName;
      else if (/last.?name|family.?name|surname|nom de famille/.test(descriptor)) value = lastName;
      else if (/full.?name|your.?name|candidate.?name|nom complet/.test(descriptor)) value = profile.name;
      else if (/city|ville|localite/.test(descriptor)) value = profile.city;
      else if (
        /cover.?letter|motivation|lettre|lettre de candidature/.test(descriptor) &&
        element instanceof HTMLTextAreaElement
      )
        value = letter;
      if (setValue(element, value)) filled += 1;
    }

    const obstacles = manual.length || document.querySelector('iframe[src*="captcha"],[class*="captcha"]');
    sendResponse({
      message: obstacles
        ? filled + ' champ(s) rempli(s). Document, consentement ou contrôle à vérifier manuellement.'
        : filled
          ? `${filled} champ(s) prérempli(s). Vérifie les informations et complète les champs manquants.`
          : 'Aucun champ vide reconnu. Vérifie les champs manuellement.',
    });
    return true;
  });
})();
