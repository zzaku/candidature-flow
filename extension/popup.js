// For a linked dossier only the public reference is sent to the local UI.
// The popup never receives the candidate's documents or campaign tickets.
async function connectedPanel() {
  const button = document.getElementById('reviewOffer');
  const state = document.getElementById('batchState');
  const hint = document.getElementById('batchHint');
  const toggle = document.getElementById('showManual');
  const manual = document.getElementById('manual');
  toggle.onclick = () => {
    manual.hidden = !manual.hidden;
    toggle.setAttribute('aria-expanded', String(!manual.hidden));
  };
  function offline() {
    state.textContent = 'Application à connecter';
    hint.textContent =
      'Ouvre CandidatureFlow dans ce profil Chrome et garde l’onglet ouvert. Si nécessaire, recharge la page.';
    button.textContent = 'Ouvrir CandidatureFlow';
    button.onclick = () => chrome.tabs.create({ url: 'http://127.0.0.1:5173/' });
  }
  try {
    const { appTab } = await chrome.storage.session.get('appTab');
    if (!appTab || !(await chrome.tabs.sendMessage(appTab, { type: 'flowStatus' }))) return offline();
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const u = new URL(tab?.url || 'about:blank');
    const supported =
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      [
        'jobs.smartrecruiters.com',
        'jobs.lever.co',
        'boards.greenhouse.io',
        'job-boards.greenhouse.io',
      ].includes(u.hostname);
    state.textContent = 'Extension connectée';
    hint.textContent =
      'Dès que tu valides un lot, le profil, le CV et chaque lettre sont repris automatiquement. Tu peux fermer ce panneau.';
    button.textContent = supported ? 'Retrouver et vérifier ce dossier' : 'Voir mes candidatures';
    button.onclick = async () => {
      try {
        if (
          !(await chrome.tabs.sendMessage(appTab, {
            type: 'flowReview',
            url: supported ? u.origin + u.pathname : '',
          }))
        )
          return offline();
        const focused = await chrome.tabs.update(appTab, { active: true });
        await chrome.windows.update(focused.windowId, { focused: true });
        window.close();
      } catch {
        offline();
      }
    };
  } catch {
    offline();
  }
}
connectedPanel();
const profileFile = document.getElementById('profileFile');
const profileState = document.getElementById('profileState');
const letterInput = document.getElementById('letter');
const fillButton = document.getElementById('fillButton');
const result = document.getElementById('result');

let profile = null;

chrome.storage.local.get(['candidateProfile'], (stored) => {
  if (stored.candidateProfile) {
    profile = stored.candidateProfile;
    profileState.textContent = `Profil chargé : ${profile.name || 'Candidat'}`;
  }
});

profileFile.addEventListener('change', async () => {
  const file = profileFile.files?.[0];
  if (!file) return;
  try {
    profile = JSON.parse(await file.text());
    if (!profile || typeof profile !== 'object' || !profile.name) throw new Error('Profil invalide');
    await chrome.storage.local.set({ candidateProfile: profile });
    profileState.textContent = `Profil chargé : ${profile.name}`;
  } catch {
    profile = null;
    profileState.textContent = 'Fichier JSON invalide. Réexporte le profil depuis CandidatureFlow.';
  }
});

fillButton.addEventListener('click', async () => {
  result.textContent = '';
  if (!profile) {
    result.textContent = 'Importe d’abord le profil JSON.';
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) {
    result.textContent = 'Ouvre d’abord un formulaire de candidature dans un onglet web.';
    return;
  }
  try {
    async function pdf(id) {
      const file = document.getElementById(id).files[0];
      if (!file) return;
      if (file.size > 10485760 || (await file.slice(0, 5).text()) !== '%PDF-') throw Error();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    const cv = await pdf('cv'),
      cover = await pdf('cover');
    if (
      (cv || cover) &&
      (!tab.url.startsWith('https:') ||
        !confirm('Transmettre les PDF sélectionnés à ' + new URL(tab.url).origin + ' ?'))
    )
      return;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fields.js', 'content.js'] });
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: 'CANDIDATURE_FLOW_FILL',
      profile,
      cv,
      cover,
      letter: letterInput.value,
    });
    result.textContent = response?.message || 'Préremplissage terminé. Vérifie les champs.';
  } catch {
    result.textContent = 'Impossible de remplir cette page. Essaie de recharger le site carrière.';
  }
});

// A manual bookmark using the tab metadata alone. No page script or network request.
async function offerBasket() {
  const field = (id) => document.getElementById(id);
  const status = field('offerStatus');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith('https://')) {
    field('offerLink').value = tab.url;
    field('offerTitle').value = (tab.title || '').slice(0, 160);
  }
  const load = async () => (await chrome.storage.local.get(['bookmarks'])).bookmarks || [];
  const count = (entries) => {
    field('exportOffers').textContent = 'Exporter (' + entries.length + ')';
    field('exportOffers').disabled = field('clearOffers').disabled = !entries.length;
  };
  count(await load());
  field('collectOffer').onclick = async () => {
    try {
      const url = new URL(field('offerLink').value);
      if (
        url.protocol !== 'https:' ||
        url.port ||
        url.username ||
        url.password ||
        url.href.length > 2000 ||
        !field('offerTitle').value.trim()
      )
        throw Error();
      for (const k of [...url.searchParams.keys()]) {
        if (/^(token|key|auth|access_token|code|signature|session|secret)$/i.test(k))
          return void (status.textContent = 'Utilise un lien de partage public sans identifiant de session.');
        if (/^(utm_|gclid$|fbclid$|trk$)/i.test(k)) url.searchParams.delete(k);
      }
      const entries = await load();
      if (entries.some((x) => x.url === url.href))
        return void (status.textContent = 'Offre déjà enregistrée.');
      entries.push({
        url: url.href,
        company: field('offerCompany').value.trim() || url.hostname,
        position: field('offerTitle').value.trim(),
        city: field('offerCity').value.trim(),
      });
      await chrome.storage.local.set({ bookmarks: entries });
      count(entries);
      status.textContent = 'Offre enregistrée dans la sélection.';
    } catch {
      status.textContent = 'Vérifie le lien HTTPS, le poste et le stockage local.';
    }
  };
  field('exportOffers').onclick = async () => {
    const entries = await load();
    const cell = (value) =>
      '"' +
      value
        .replace(/[\r\n\t]/g, ' ')
        .replace(/^\s*[=+@-]/, "'$&")
        .replaceAll('"', '""') +
      '"';
    const csv = [
      'entreprise;poste;ville;url',
      ...entries.map((x) => [x.company, x.position, x.city, x.url].map(cell).join(';')),
    ].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'offres.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  field('clearOffers').onclick = async () => {
    if (!confirm('Supprimer la sélection de l’extension ?')) return;
    await chrome.storage.local.set({ bookmarks: [] });
    count([]);
    status.textContent = 'Sélection vidée.';
  };
}
offerBasket().catch(() => {
  document.getElementById('offerStatus').textContent = 'Sélection indisponible.';
});
