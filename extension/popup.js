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
