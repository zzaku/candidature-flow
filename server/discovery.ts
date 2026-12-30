import { matchesZone, matchesCity } from '../shared/geo.js';
import { identity } from '../shared/identity.js';
import { franceTravail } from './providers.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { boards, provider, collectBoard, type Offer } from './collect.js';
import { scheduleDetails, enrich } from './details.js';
import { db } from './store.js';
const contract = z.enum(['', 'CDI', 'CDD', 'Intérim', 'Stage', 'Alternance', 'Freelance']);
const weights = z.object({
  role: z.number().min(0).max(100),
  skills: z.number().min(0).max(100),
  distance: z.number().min(0).max(100),
  contract: z.number().min(0).max(100),
  fresh: z.number().min(0).max(100),
});
export const preferences = z.object({
  sources: z.array(provider).min(1).max(8),
  zone: z.enum(['', 'idf', '75', '77', '78', '91', '92', '93', '94', '95']).default(''),
  city: z.string().max(150),
  contract,
  q: z.string().max(120),
  profile: z.string().max(20000),
  near: z.string().max(150),
  ai: z.boolean(),
  page: z.number().int().positive(),
  custom: z
    .string()
    .regex(/^[\w-]{0,80}$/)
    .default(''),
  contracts: z.array(contract).max(6).default([]),
  areas: z.string().max(400).default(''),
  exclude: z.string().max(500).default(''),
  expanded: z.boolean().default(true),
  remote: z.boolean().default(false),
  radius: z.number().positive().max(1500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  weights: weights.optional(),
  refresh: z.boolean().default(false),
  snapshot: z.string().uuid().optional(),
});
export type Options = z.infer<typeof preferences>;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stop = new Set(
  'avec dans pour des les une sur par aux chez est ses mon mes vos notre votre plus tous entre ainsi experience competences formation profil poste travail equipe depuis professionnelle professionnel cours emploi recherche contrat missions annees paris france vous nous'.split(
    ' ',
  ),
);
function words(s: string) {
  return [...new Set(fold(s).match(/[a-z]{3,}/g) ?? [])]
    .filter((w) => !stop.has(w))
    .map((w) =>
      w
        .replace(/s$/, '')
        .replace(/trice$/, 'teur')
        .replace(/ive$/, 'if')
        .replace(/(ant|ent|ier)e$/, '$1'),
    );
}
const terms: Record<string, RegExp> = {
  CDI: /\bcdi\b|permanent|indetermine/,
  CDD: /\bcdd\b|fixed.term|duree determine/,
  Intérim: /interim|temporary/,
  Stage: /\bstage\b|internship/,
  Alternance: /alternan|apprenti/,
  Freelance: /freelance|independant/,
};
function coordinates(a: number, b: number, x: number, y: number) {
  const r = Math.PI / 180;
  return (
    Math.round(
      12742 *
        Math.asin(
          Math.sqrt(
            Math.sin(((x - a) * r) / 2) ** 2 +
              Math.cos(a * r) * Math.cos(x * r) * Math.sin(((y - b) * r) / 2) ** 2,
          ),
        ) *
        10,
    ) / 10
  );
}
const split = (s = '') =>
  s
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
const contractName = (j: Offer) =>
  Object.keys(terms).find((k) => terms[k].test(fold(j.contract + ' ' + j.position))) || '';
function relevant(j: Offer, q: string, expanded: boolean) {
  const text = fold(j.position + ' ' + j.description);
  return split(q).some((raw) => {
    const phrase = fold(raw);
    if (!expanded || /^".*"$/.test(phrase)) return text.includes(phrase.replace(/^"|"$/g, ''));
    const wanted = words(phrase),
      found = new Set(words(text));
    if (!wanted.length) return text.includes(phrase);
    return wanted.every(
      (w) =>
        found.has(w) ||
        (wanted.includes('saisie') &&
          ['agent', 'operateur'].includes(w) &&
          ['agent', 'operateur'].some((a) => found.has(a))),
    );
  });
}
export function rank(rows: Offer[], f: Options, roles: string[] = [], excluded: Record<string, number> = {}) {
  const profile = new Set(words(f.profile)),
    suggestions = new Set(words(roles.join(' '))),
    near = f.near?.split(/[,(/]/)[0].replace(/\d/g, '').trim();
  const seen = new Set<string>(),
    groups = new Map<string, number>();
  const weights = f.weights || { role: 45, skills: 20, distance: 15, contract: 10, fresh: 10 };
  const contracts = f.contracts?.length ? f.contracts : f.contract ? [f.contract] : [];
  const areas = split(f.areas);
  const banned = split(f.exclude).map(fold);
  const results = [];
  for (const j of rows) {
    const group = fold([j.company, j.position, j.city].join('|'));
    const key =
      (j.offerUrl ? identity(j.offerUrl) : '') ||
      (j.reference ? [j.source, j.board, j.sourceId || j.reference].join('|') : j.offerUrl || group);
    const locations = [...new Set([j.city, ...(j.locations || [])].filter(Boolean))];
    const normalized = contractName(j);
    const km =
      f.lat != null && f.lon != null && j.lat != null && j.lon != null
        ? coordinates(f.lat, f.lon, j.lat, j.lon)
        : undefined;
    const remote = j.remote || /teletravail|remote/i.test(fold(j.city + ' ' + j.position));
    const inZone = locations.some(
      (c) =>
        matchesZone(c, f.zone) &&
        matchesCity(c, f.city) &&
        (!areas.length || areas.some((a) => matchesZone(c, a) || matchesCity(c, a))),
    );
    const reason =
      j.expired ||
      (j.deadline && Date.parse(j.deadline) + (j.deadline.length === 10 ? 86400000 : 0) <= Date.now())
        ? 'clôturée'
        : seen.has(key)
          ? 'copie'
          : banned.some((s) => fold([j.company, j.description, j.position].join(' ')).includes(s))
            ? 'exclusion'
            : f.q.trim() && !relevant(j, f.q, f.expanded)
              ? 'métier'
              : contracts.length && normalized && !contracts.includes(normalized as any)
                ? 'contrat'
                : !(remote && f.remote) &&
                    ((locations.length && !inZone) || (f.radius && km != null && km > f.radius))
                  ? 'mobilité'
                  : '';
    if (reason) {
      excluded[reason] = (excluded[reason] || 0) + 1;
      continue;
    }
    seen.add(key);
    groups.set(group, (groups.get(group) || 0) + 1);
    const matches = words(j.position).filter((w) => profile.has(w) || suggestions.has(w));
    const skills = words(j.description)
      .filter((w) => profile.has(w))
      .slice(0, 5);
    const local = !!near && locations.some((c) => matchesCity(c, near));
    const age = (Date.now() - Date.parse(j.published || '')) / 86400000;
    const points = {
      métier: Math.round(weights.role * Math.min(1, (matches.length + (f.q ? 1 : 0)) / 2)),
      compétences: Math.round((weights.skills * skills.length) / 5),
      mobilité: Math.round(
        weights.distance *
          (km != null ? Math.max(0, 1 - km / (f.radius || 100)) : local || (f.remote && remote) ? 1 : 0),
      ),
      contrat: contracts.length && normalized ? weights.contract : 0,
      récence: age >= 0 && age < 30 ? Math.round(weights.fresh * (1 - age / 30)) : 0,
    };
    const gaps = [
      !locations.length ? 'Lieu inconnu' : '',
      !normalized ? 'Contrat inconnu' : '',
      f.radius && km == null ? 'Distance inconnue' : '',
      j.archive ? 'Archive à vérifier' : '',
    ].filter(Boolean);
    results.push({
      ...j,
      group,
      key,
      km,
      normalized,
      gaps,
      points,
      score: Object.values(points).reduce((a, b) => a + b, 0),
      compatibility: Math.round(
        (100 * Object.values(points).reduce((a, b) => a + b, 0)) /
          Math.max(
            1,
            Object.values(weights).reduce((a, b) => a + b, 0),
          ),
      ),
      local,
      matches: [...new Set([...matches, ...skills])].slice(0, 5),
    });
  }
  return results
    .map((j) => ({ ...j, similar: (groups.get(j.group) || 0) > 1 }))
    .sort((a, b) => b.score - a.score || a.group.localeCompare(b.group) || a.key.localeCompare(b.key));
}
export type Ranked = ReturnType<typeof rank>[number];
function historical(jobs: Ranked[]) {
  const known = new Set(
    db
      .prepare('select ref from offers union select ref from dossiers where ref is not null')
      .all()
      .map((row) => identity(String(row.ref))),
  );
  return jobs.filter((j) => known.has(identity(j.offerUrl))).map((j) => j.key);
}
export function snapshot(id: string) {
  const row = db
    .prepare('select data from snapshots where id=? and created>?')
    .get(id, Date.now() - 86400000);
  if (!row) throw Error('expired');
  return JSON.parse(String(row.data)) as {
    jobs: Ranked[];
    failed: string[];
    count: number;
    total: number;
    roles: string[];
    cities: string[];
    stats: unknown[];
    excluded: Record<string, number>;
  };
}
export async function discover(f: Options) {
  if (f.snapshot) {
    const result = snapshot(f.snapshot);
    return {
      ...result,
      known: historical(result.jobs),
      snapshot: f.snapshot,
      jobs: result.jobs.slice((f.page - 1) * 10, f.page * 10),
    };
  }
  const list = boards(f.sources, f.custom);
  const requests = Promise.all(
    list.map((b) => (b.source === 'france' ? franceTravail(f) : collectBoard(b, !!f.custom, f.refresh))),
  );
  let roles: string[] = [];
  if (f.ai && f.profile.trim()) {
    try {
      const { claude, parseProfileJson } = await import('./ai.js');
      roles = z
        .array(z.string().max(100))
        .max(8)
        .parse(
          parseProfileJson(
            await claude(
              'Propose 5 métiers en français au format tableau JSON, sans coordonnées.',
              f.profile,
              true,
            ),
          ),
        );
    } catch {}
  }
  const batches = await requests,
    rows = enrich(batches.flatMap((b) => b.rows));
  const excluded: Record<string, number> = {};
  const jobs = rank(rows, f, roles, excluded),
    id = randomUUID();
  scheduleDetails(jobs.filter((j) => !j.manual && j.description.length < 120).slice(0, 200));
  const stats = batches.map(({ key, status, rows }, i) => ({
    key,
    state: status?.state || 'local',
    error: status?.error,
    retry: status?.retry,
    before: rows.length,
    after: jobs.filter((j) => j.source === list[i].source && j.board === list[i].board).length,
  }));
  const result = {
    known: historical(jobs),
    jobs,
    total: jobs.length,
    roles,
    cities: [...new Set(rows.map((j) => j.city).filter(Boolean))].sort(),
    failed: stats.filter((b) => b.error).map((b) => b.key + ' ' + b.error),
    count: batches.length,
    stats,
    excluded,
  };
  db.prepare('delete from snapshots where created<?').run(Date.now() - 86400000);
  db.prepare('insert into snapshots values(?,?,?)').run(id, Date.now(), JSON.stringify(result));
  return { ...result, snapshot: id, jobs: jobs.slice((f.page - 1) * 10, f.page * 10) };
}
export async function publicListings() {
  const batches = await Promise.all(boards(['smart', 'lever', 'greenhouse']).map((b) => collectBoard(b)));
  return batches.flatMap((b) => b.rows);
}
