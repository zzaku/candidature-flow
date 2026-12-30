import { identity } from '../shared/identity.js';
import { parse } from 'csv-parse';
import PostalMime from 'postal-mime';
import { Readable } from 'node:stream';
import { plain } from './jobs.js';
import { hash } from './store.js';
export const datasets = {
  region: [
    'offres-demploi-de-la-region-ile-de-france',
    'data.iledefrance.fr',
    'https://www.iledefrance.fr/la-region-recrute',
  ],
  bpce: ['groupe-bpce-offres-emploi-publiques', 'bpce.opendatasoft.com', 'https://recrutement.bpce.fr/'],
  csp: [
    'les-offres-diffusees-sur-choisir-le-service-public',
    'static.data.gouv.fr',
    'https://choisirleservicepublic.gouv.fr/nos-offres/',
  ],
};
export type PublicSource = keyof typeof datasets;
export function cleanLink(s: string) {
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port) return u.href;
  } catch {}
  return '';
}
function date(s: string) {
  const d = s?.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1');
  return d || '';
}
export function normalize(source: PublicSource | 'local', r: Record<string, string>) {
  const reference = plain(r.ref || r.Référence || r["référence de l'offre"] || r.reference || r.url);
  const position = plain(
    r['Titre du poste'] || r["Titre de l'annonce"] || r['Intitulé du poste'] || r.position || r.poste,
  );
  const company = plain(
    r['Nom de la collectivité'] ||
      r.Entreprise ||
      r.Employeur ||
      r['Organisme de rattachement'] ||
      r.company ||
      r.entreprise,
  );
  const city = plain(
    r['Commune du lycée'] ||
      r['Lieu de Travail'] ||
      r.Localisation ||
      r.Ville ||
      r["Lieu d'affectation"] ||
      r['Localisation du poste'] ||
      r.city ||
      r.ville,
  );
  const deadline = date(r['Date de fin de publication par défaut'] || r.deadline);
  const published = date(
    r['Date de mise en ligne'] ||
      r['Date dernière modification'] ||
      r['Date de première publication'] ||
      r.published,
  );
  const contract = plain(r['Type de contrat'] || r['Nature de contrat'] || r.contract || r.contrat);
  const description = plain(
    [
      r.description,
      r['Définition de la mission  (format texte)'],
      r['Vos Missions (format texte)'],
      r['Votre Profil (format texte)'],
      r['Compétences attendues'],
    ]
      .filter(Boolean)
      .join(' '),
  ).slice(0, 16000);
  const link =
    cleanLink(r['URL candidature']) || cleanLink(r["Visualisation de l'offre"]) || cleanLink(r.url);
  // A published reference is not necessarily a unique vacancy key.
  const sourceId =
    source === 'region' && r.id
      ? plain(r.id)
      : source === 'bpce' && link
        ? hash(reference + '|' + link)
        : reference;
  const offerUrl =
    link ||
    (source === 'local'
      ? ''
      : datasets[source][2] +
        '#' +
        encodeURIComponent(reference) +
        (source === 'region' && r.id ? '-' + encodeURIComponent(sourceId) : ''));
  if (!offerUrl || !reference || !position) return;
  const expired =
    /clos|ferm[eé]|pourvu/i.test(r['Statut du poste'] || '') ||
    Date.parse(deadline) + (deadline.length === 10 ? 86400000 : 0) <= Date.now();
  return {
    company,
    position,
    city,
    contract,
    description,
    reference,
    sourceId,
    locations: city ? [city] : [],
    source,
    board: source,
    offerUrl,
    applyUrl: cleanLink(r['URL candidature']),
    expired,
    published,
    deadline,
    manual: true,
    portalOnly: !link,
    remote: /oui|yes/i.test(r.teletravail || r.Télétravail || ''),
    lat: Number(r.lat) || undefined,
    lon: Number(r.lon) || undefined,
  };
}
export async function* csvRows(stream: Readable, source: PublicSource | 'local', delimiter = ';') {
  const parser = stream.pipe(
    parse({
      bom: true,
      columns: true,
      delimiter,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 500000,
      relax_quotes: true,
    }),
  );
  stream.on('error', (e) => parser.destroy(e));
  let bytes = 0;
  stream.on('data', (chunk) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 320 * 1024 * 1024) stream.destroy(Error('limit'));
  });
  let count = 0;
  try {
    for await (const r of parser) {
      const row = normalize(source, r);
      if (row) {
        count++;
        yield row;
      }
    }
    if (!count) throw Error('schema');
  } finally {
    stream.destroy();
    parser.destroy();
  }
}
export async function* publicFeed(source: PublicSource) {
  const [slug, hostname] = datasets[source];
  const get = async (url: string, timeout: number) => {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
    if (!response.ok || !response.body) throw Error('HTTP ' + response.status);
    return response;
  };
  const d = await (await get('https://www.data.gouv.fr/api/1/datasets/' + slug + '/', 9000)).json();
  if (d.license !== 'lov2') throw Error('licence');
  type Resource = { format: string; last_modified: string; url: string };
  const latest = d.resources
    .filter((r: Resource) => r.format === 'csv' && new URL(r.url).hostname === hostname)
    .sort((a: Resource, b: Resource) => Date.parse(b.last_modified) - Date.parse(a.last_modified))[0];
  if (!latest || !cleanLink(latest.url)) throw Error('schema');
  const response = await get(latest.url, 50000);
  for await (const row of csvRows(Readable.fromWeb(response.body as any), source)) {
    yield {
      ...row,
      provenance: 'https://www.data.gouv.fr/datasets/' + slug,
      updated: latest.last_modified,
      archive: Date.now() - Date.parse(latest.last_modified) > (source === 'csp' ? 14 : 4) * 86400000,
    };
  }
}
export async function localFile(type: 'csv' | 'eml' | 'links', bytes: Buffer) {
  if (type === 'csv') {
    const rows = [];
    for await (const r of csvRows(
      Readable.from([bytes]),
      'local',
      bytes.toString('utf8', 0, 400).split('\n')[0].includes(';') ? ';' : ',',
    ))
      rows.push(r);
    return rows;
  }
  let title = 'Offre importée',
    text = bytes.toString('utf8');
  if (type === 'eml') {
    const mail = await new PostalMime({ maxNestingDepth: 12 }).parse(bytes);
    title = plain(mail.subject).slice(0, 160) || title;
    text = [
      mail.text || '',
      ...[...(mail.html || '').matchAll(/<a\b[^>]*?\bhref\s*=\s*["'](https:\/\/[^"']+)/gi)].map((m) =>
        m[1].replace(/&amp;/g, '&'),
      ),
    ].join('\n');
  }
  const urls = [...new Set((text.match(/https:\/\/[^\s<>"]+/g) || []).map(cleanLink).filter(Boolean))].slice(
    0,
    500,
  );
  const useful =
    type !== 'eml'
      ? urls
      : urls.filter((url) => {
          const u = new URL(url);
          if (
            /unsubscribe|desabonn|désabonn|manage.alert|privacy|tracking.pixel|preferences|\/help\/|\/login|\/support|\.(png|svg|jpe?g|gif)$/i.test(
              u.pathname + u.search,
            )
          )
            return false;
          if (/(^|\.)indeed\.(fr|com)$/.test(u.hostname)) return identity(url).startsWith('indeed:');
          if (/(^|\.)welcometothejungle\.com$/.test(u.hostname)) return /\/jobs\/[^/]+/.test(u.pathname);
          if (/(^|\.)linkedin\.com$/.test(u.hostname)) return identity(url).startsWith('linkedin:');
          return u.pathname !== '/' || !!u.search;
        });
  return [...new Map(useful.map((u) => [identity(u), u])).values()].map((url) =>
    normalize('local', {
      position: title,
      company: new URL(url).hostname,
      url,
      reference: hash(identity(url)),
    })!,
  );
}
