import { posting } from './posting.js';
export function identity(link: string) {
  const ref = posting(link);
  if (ref) return ref.api;
  try {
    const u = new URL(link);
    if (/(^|\.)indeed\.(fr|com)$/.test(u.hostname)) {
      const id = u.searchParams.get('jk') || u.searchParams.get('vjk');
      if (id && /^[\w-]+$/.test(id)) return 'indeed:' + id;
    }
    if (/(^|\.)linkedin\.com$/.test(u.hostname)) {
      const id =
        u.pathname.match(/\/jobs\/view\/(?:[\w-]+-)?(\d+)\/?$/)?.[1] || u.searchParams.get('currentJobId');
      if (id) return 'linkedin:' + id;
    }
    for (const name of [...u.searchParams.keys()])
      if (/^(utm_|gclid$|fbclid$|trk$|trackingId$)/i.test(name)) u.searchParams.delete(name);
    u.searchParams.sort();
    u.pathname = u.pathname.replace(/\/$/, '');
    return u.href;
  } catch {
    return link;
  }
}
export function boardLinks(q: string, city: string) {
  const what = encodeURIComponent(q.trim()),
    where = encodeURIComponent(city.trim());
  return {
    Indeed: 'https://fr.indeed.com/jobs?q=' + what + '&l=' + where,
    'Welcome to the Jungle':
      'https://www.welcometothejungle.com/fr/jobs?query=' + encodeURIComponent((q + ' ' + city).trim()),
    'France Travail': 'https://candidat.francetravail.fr/offres/recherche?motsCles=' + what,
    LinkedIn: 'https://www.linkedin.com/jobs/search/?keywords=' + what + '&location=' + where,
    HelloWork: 'https://www.hellowork.com/fr-fr/emploi/recherche.html?k=' + what + '&l=' + where,
    Apec: 'https://www.apec.fr/candidat/recherche-emploi.html/emploi?motsCles=' + what,
  };
}
