(() => {
  if (window.__candidatureFlowInstalled) return;
  window.__candidatureFlowInstalled = true;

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
    const firstName = profile.givenName || parts[0] || '';
    const lastName = profile.familyName || parts.slice(1).join(' ');
    let filled = 0;

    const manual = [];
    const supplied = new Set();
    const forms = [...document.forms].filter((f) =>
      f.querySelector(
        'input[type=file],input[autocomplete=given-name],input[name*=first i],input[name*=prenom i],textarea[name*=cover i]',
      ),
    );
    if (
      (document.forms.length && forms.length !== 1) ||
      document.querySelector('[data-sitekey],iframe[src*=captcha i],[class*=captcha i]')
    ) {
      sendResponse({ message: 'Formulaire ambigu ou contrôle de sécurité.' });
      return true;
    }
    const root = forms[0] || document;
    const fields = [
      ...root.querySelectorAll(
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
      if (element.closest('header,nav,[role=search]')) continue;
      const key = globalThis.classifyFlowField(
        [
          element.name,
          element.id,
          element.placeholder,
          element.autocomplete,
          element.getAttribute('aria-label'),
          element.getAttribute('formcontrolname'),
          element.getAttribute('data-testid'),
          ...[...(element.labels || [])].map((l) => l.innerText),
        ],
        element.type,
      );
      if (key === 'sensitive' || key === 'unknown' || key === 'optional') {
        if (element.required || key === 'sensitive') manual.push('validation');
        continue;
      }
      if (element.type === 'file') {
        const data = message[key];
        if (!data || supplied.has(key)) {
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
      const value = {
        first: firstName,
        last: lastName,
        name: profile.name,
        email: profile.email,
        phone: profile.phone,
        city: profile.city,
        letter,
      }[key];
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
