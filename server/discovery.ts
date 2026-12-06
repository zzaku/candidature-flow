import { matchesZone, matchesCity } from '../shared/geo.js';
import { z } from 'zod';
import { search, sources } from './jobs.js';

const catalog = {
  lever: ['blablacar', 'vestiairecollective'],
  greenhouse: ['deliveroo', 'datadog'],
  smart: ['Eurofins', 'VeoliaEnvironnementSA', 'AccorHotel', 'KIABI', 'METROMAKRO', 'SopraSteria1'],
};
const provider = z.enum(['lever', 'greenhouse', 'smart']);
type Provider = z.infer<typeof provider>;
export const preferences = z.object({
  sources: z.array(provider).min(1).max(3),
  zone: z.enum(['', 'idf', '75', '77', '78', '91', '92', '93', '94', '95']).default(''),
  city: z.string().max(150),
  contract: z.enum(['', 'CDI', 'CDD', 'Intérim', 'Stage', 'Alternance', 'Freelance']),
  q: z.string().max(120),
  profile: z.string().max(20000),
  near: z.string().max(150),
  ai: z.boolean(),
  page: z.number().int().positive(),
  custom: z
    .string()
    .regex(/^[\w-]{0,80}$/)
    .default(''),
});
type Options = z.infer<typeof preferences>;
type Offer = ReturnType<typeof search>['jobs'][number] & { source: Provider };
const cache = new Map<string, { until: number; data: Promise<Offer[]> }>();
async function board(source: Provider, id: string, custom: boolean) {
  const url = sources[source](id) + (source === 'smart' && !custom ? '&country=fr' : '');
  const hit = cache.get(url);
  if (hit && hit.until > Date.now()) return hit.data;
  const data = (async () => {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error();
    const d = await r.json();
    const rows = d.jobs ?? d.content ?? d;
    if (!Array.isArray(rows)) throw Error();
    return search(rows, { source, board: id, q: '', city: '', contract: '', page: 1 }, rows.length).jobs.map(
      (j) => ({ ...j, source }),
    );
  })();
  if (!custom) cache.set(url, { until: Date.now() + 300000, data });
  try {
    return await data;
  } catch (e) {
    cache.delete(url);
    throw e;
  }
}
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stop = new Set(
  'avec dans pour des les une sur par aux chez est ses mon mes vos notre votre plus tous entre ainsi experience competences formation profil poste travail equipe depuis professionnelle professionnel cours emploi recherche contrat missions annees paris france vous nous'.split(
    ' ',
  ),
);
function words(s: string) {
  return [...new Set(fold(s).match(/[a-z]{3,}/g) ?? [])]
    .filter((w) => !stop.has(w))
    .map((w) => (w.length > 4 ? w.replace(/s$/, '') : w));
}
const contractTerms: Record<string, RegExp> = {
  CDI: /\bcdi\b|permanent/,
  CDD: /\bcdd\b|fixed.term/,
  Intérim: /interim|temporary/,
  Stage: /\bstage\b|internship/,
  Alternance: /alternan|apprenti/,
  Freelance: /freelance|independant/,
};
export function rank(rows: Offer[], f: Options, roles: string[] = []) {
  const terms = new Set(words(f.profile));
  const inferred = new Set(words(roles.join(' ')));
  const near = fold(f.near).split(/[,(/]/)[0].replace(/\d/g, '').trim();
  const seen = new Set<string>();
  const results = [];
  for (const j of rows) {
    const key = fold([j.company, j.position, j.city].join('|'));
    const location = fold(j.city);
    const title = fold(j.position);
    const text = fold(j.position + ' ' + j.description);
    if (
      seen.has(key) ||
      !matchesZone(j.city, f.zone) ||
      !matchesCity(j.city, f.city) ||
      !fold(f.q)
        .trim()
        .split(/\s+/)
        .every((w) => text.includes(w))
    )
      continue;
    const contract = fold(j.contract + ' ' + title);
    if (f.contract && !contractTerms[f.contract].test(contract)) continue;
    seen.add(key);
    const matches = words(title).filter((w) => terms.has(w) || inferred.has(w));
    const skills = words(j.description)
      .filter((w) => terms.has(w))
      .slice(0, 5);
    const local = Boolean(near && location.includes(near));
    const score =
      matches.length * 10 +
      skills.length +
      (local ? 7 : 0) +
      Number(location.includes('france') || j.source === 'smart');
    results.push({ ...j, score, local, matches: [...new Set([...matches, ...skills])].slice(0, 4) });
  }
  return results.sort((a, b) => b.score - a.score);
}
export async function discover(f: Options) {
  const boards = f.sources.flatMap((s) => (f.custom ? [f.custom] : catalog[s]).map((id) => ({ s, id })));
  const requests = Promise.allSettled(boards.map(({ s, id }) => board(s, id, !!f.custom)));
  let roles: string[] = [];
  if (f.ai && f.profile.trim()) {
    try {
      const { claude, parseProfileJson } = await import('./ai.js');
      const answer = await claude(
        'Propose les 5 intitulés de métiers les plus pertinents pour ce parcours, en français. Réponds uniquement avec un tableau JSON de chaînes. Aucune coordonnée.',
        f.profile,
        true,
      );
      roles = z.array(z.string().max(100)).max(8).parse(parseProfileJson(answer));
    } catch {
      /* classement local disponible */
    }
  }
  const data = await requests;
  const rows = data.flatMap((d) => (d.status === 'fulfilled' ? d.value : []));
  const ranked = rank(rows, f, roles);
  return {
    cities: [...new Set(rows.map((j) => j.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')),
    jobs: ranked.slice((f.page - 1) * 10, f.page * 10),
    total: ranked.length,
    roles,
    failed: data.flatMap((d, i) => (d.status === 'rejected' ? [boards[i].id] : [])),
    count: boards.length,
  };
}

export async function publicListings() {
  const batches = await Promise.allSettled(
    provider.options.flatMap((source) => catalog[source].map((id) => board(source, id, false))),
  );
  return batches.flatMap((b) => (b.status === 'fulfilled' ? b.value : []));
}
