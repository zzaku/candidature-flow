import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db, documentVersion, hash, transaction, workspace } from './store.js';
import { discover, preferences, snapshot, type Ranked } from './discovery.js';
import { profile as candidate, application } from '../src/lib/backup.js';
import { createLocalLetter, makeEmailSubject } from '../src/lib/letters.js';
import type { CandidateProfile, Application } from '../src/types.js';
import { claude, usage } from './ai.js';
import { control, enqueue } from './queue.js';
import { allowed } from './web.js';
import { searchEmployers } from './spontaneous.js';
import { validEmail } from '../shared/contact.js';
import { identity } from '../shared/identity.js';
import { posting } from '../shared/posting.js';

const paris = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});
const day = 86400000;
export function nextTime(time: string, frequency: string, from: number) {
  if (frequency === 'hourly') return from + 3600000;
  const today = paris.format(from).split(' ')[0];
  const lastClock = paris.format(from).split(' ')[1];
  let tick = from - (from % 60000) + 60000;
  for (; tick < from + 9 * day; tick += 60000) {
    const [dow, clock] = paris.format(tick).split(' ');
    if (
      time === clock &&
      !(dow === today && lastClock >= time && tick - from < 3 * 3600000) &&
      (frequency !== 'weekly' || dow === today) &&
      (frequency !== 'weekdays' || !/^sam|^dim/.test(dow))
    )
      return tick;
  }
  throw Error('Échéance invalide');
}
const schema = z.object({
  name: z.string().trim().min(1).max(100),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  frequency: z.enum(['hourly', 'daily', 'weekdays', 'weekly']),
  mode: z.enum(['simulation', 'prepare', 'prefill', 'submit']).default('simulation'),
  profile: candidate,
  options: preferences,
  limit: z.number().int().min(1).max(100),
  threshold: z.number().int().min(0).max(500),
  digest: z.string().optional(),
  approved: z.boolean().default(false),
  scope: z.array(application).max(100).default([]),
  aiLetters: z.boolean().default(false),
  direct: z.boolean().default(false),
  cooldown: z.number().int().min(1).max(3650).optional(),
});
type Rule = z.output<typeof schema>;
function currentDigest() {
  const pdf = db.prepare('select pdf from cv').get()?.pdf;
  return pdf ? hash(Buffer.from(pdf as Uint8Array)) : '';
}
const real = (s: Rule) => s.mode === 'prefill' || s.mode === 'submit';
function unchanged(s: Rule) {
  const saved = workspace();
  return (
    saved &&
    currentDigest() &&
    s.digest === currentDigest() &&
    JSON.stringify(saved.profile) === JSON.stringify(s.profile) &&
    s.scope.every((a) => saved.applications.some((v: Application) => JSON.stringify(v) === JSON.stringify(a)))
  );
}
export function saveRule(raw: unknown) {
  const s = schema.parse(raw),
    id = randomUUID();
  s.options.snapshot = undefined;
  s.options.page = 1;
  s.options.ai = false;
  if (s.direct && s.mode === 'prefill') throw Error('Canal invalide');
  if (
    real(s) &&
    (!s.approved ||
      !s.scope.length ||
      !unchanged(s) ||
      s.scope.some(
        (a) =>
          a.manual ||
          a.status !== 'ready' ||
          a.sentAt ||
          !a.letter ||
          (s.direct
            ? a.kind !== 'spontaneous' || !validEmail(a.email) || a.emailOptOut
            : !posting(a.offerUrl) ||
              a.kind !== 'offer' ||
              (!allowed(a.offerUrl) && (s.mode === 'prefill' || !a.email))),
      ))
  )
    throw Error('Périmètre non validé');
  db.prepare("insert into rules values(?,?,1,?,?,null,'planifiée',?,null,null)").run(
    id,
    s.name,
    s.mode,
    nextTime(s.time, s.frequency, Date.now()),
    JSON.stringify(s),
  );
  return id;
}
function ready(id: number, app: Application, source: string) {
  documentVersion('letter', app.letter);
  db.prepare(
    "update drafts set state='prêt',result=?,source=?,owner=null,lease=null,updated=? where id=?",
  ).run(JSON.stringify({ ...app, letterSource: source }), source, Date.now(), id);
  db.prepare('insert or ignore into ready(draft) values(?)').run(id);
}
export function prepare(
  profile: CandidateProfile,
  items: Application[],
  ai: boolean,
  batch: string = randomUUID(),
) {
  if (items.length > 1000) throw Error('limite');
  const version = documentVersion('profile', JSON.stringify(profile));
  transaction(() => {
    if (
      Number(db.prepare("select count(*) n from drafts where state in ('attente','préparation')").get()?.n) +
        items.length >
      2000
    )
      throw Error('file pleine');
    const sql = db.prepare(
      "insert or ignore into drafts(batch,application,input,profile,ai,state,updated) values(?,?,?,?,?,'attente',?)",
    );
    for (const a of items) {
      const row = sql.run(batch, a.id, JSON.stringify(a), version, +ai, Date.now());
      if (row.changes && a.letter?.trim()) ready(Number(row.lastInsertRowid), a, 'manuel');
    }
  });
  return batch;
}
export async function prepareOne() {
  const owner = randomUUID(),
    now = Date.now();
  const d = db
    .prepare(
      `update drafts set state='préparation',owner=?,lease=? where id=(select id from drafts where state='attente' or (state='préparation' and lease<=?) order by id limit 1) returning *`,
    )
    .get(owner, now + 90000, now);
  if (!d) return;
  const a = JSON.parse(String(d.input)) as Application;
  const profile = JSON.parse(
    String(db.prepare('select data from documents where hash=?').get(d.profile)?.data),
  ) as CandidateProfile;
  let letter = createLocalLetter(profile, a),
    source = 'modèle local';
  if (d.ai) {
    try {
      const text = await claude(
        'Lettre de motivation en français. Mentionne le poste et l’entreprise tels quels. Utilise seulement les faits fournis. Aucun ajout de qualification, expérience ou diplôme. Sans champs à compléter.',
        JSON.stringify({
          profile: { ...profile, email: undefined, phone: undefined, answers: undefined },
          company: a.company,
          position: a.position,
          description: a.description,
          notes: a.notes,
          kind: a.kind,
        }),
      );
      if (!text.includes(a.company) || !text.includes(a.position) || /\[.+?\]|\{\{|lorem ipsum/i.test(text))
        throw Error('incohérente');
      letter = text;
      source = 'Claude · faits à relire';
    } catch (e) {
      source =
        'modèle local · ' +
        (e instanceof Error && e.message === 'Budget'
          ? 'budget atteint'
          : e instanceof Error && e.message === 'incohérente'
            ? 'texte incomplet'
            : 'Claude indisponible ou quota atteint');
    }
  }
  transaction(() => {
    if (db.prepare('select 1 from drafts where id=? and owner=?').get(d.id, owner))
      ready(
        Number(d.id),
        { ...a, status: 'ready', letter, emailSubject: a.emailSubject || makeEmailSubject(a) },
        source,
      );
  });
}
function fromJob(j: Ranked): Application {
  return {
    id: randomUUID(),
    company: j.company,
    position: j.position,
    description: j.description.slice(0, 7000),
    kind: 'offer',
    email: '',
    offerUrl: j.offerUrl,
    source: j.source,
    city: j.city,
    website: '',
    contactName: '',
    notes: '',
    status: 'draft',
    letter: '',
    emailSubject: '',
    createdAt: new Date().toISOString(),
    manual: j.manual,
    reference: j.reference,
    deadline: j.deadline,
  };
}
function payload(a: Application, s: Rule) {
  const smtp = (s.direct || s.mode === 'submit') && !!a.email;
  return {
    id: a.id,
    kind: a.kind,
    company: a.company,
    candidateName: s.profile.name,
    url: a.offerUrl,
    channel: smtp ? 'smtp' : 'web',
    auto: s.mode === 'submit',
    validated: s.approved,
    to: smtp ? a.email : '',
    subject: a.emailSubject || makeEmailSubject(a),
    body:
      'Madame, Monsieur,\n\nJe vous adresse ma candidature pour ' +
      a.position +
      '. Vous trouverez mon CV et ma lettre en pièces jointes.\n\nCordialement,\n' +
      s.profile.name,
    letter: a.letter || createLocalLetter(s.profile, a),
  };
}
async function matching(s: Rule) {
  const excluded = s.options.exclude
    .split(/[,;|]/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (s.direct) {
    const found = await searchEmployers(s.options);
    const candidates = found.rows.filter(
      (e) =>
        e.score >= s.threshold &&
        !excluded.some((x) => (e.company + ' ' + e.description + ' ' + e.email).toLowerCase().includes(x)),
    );
    const chosen: Application[] = candidates.map((e) => ({
      id: randomUUID(),
      company: e.company,
      position: s.profile.headline.slice(0, 160),
      description: e.description,
      kind: 'spontaneous',
      email: e.email,
      detectedEmail: e.email,
      website: e.website,
      offerUrl: '',
      notes: '',
      contactName: '',
      status: 'draft',
      letter: '',
      emailSubject: '',
      createdAt: new Date().toISOString(),
    }));
    return {
      found: found.employers,
      matched: chosen.length,
      chosen,
      partial: !!found.pending,
      approved: s.scope.filter((a) =>
        chosen.some((v) => a.company === v.company && a.email === v.email && a.website === v.website),
      ),
    };
  }
  const result = await discover({ ...s.options, refresh: true });
  const jobs = snapshot(result.snapshot).jobs.filter((j) => j.score >= s.threshold && !j.archive);
  const approved = s.scope.filter((a) =>
    jobs.some(
      (j) =>
        j.offerUrl === a.offerUrl &&
        j.position === a.position &&
        j.company === a.company &&
        !j.manual &&
        !j.similar &&
        !j.gaps.length,
    ),
  );
  return {
    found: result.stats.reduce((n: number, b: any) => n + Number(b.before), 0),
    matched: jobs.length,
    partial: !!result.failed.length,
    chosen: jobs.slice(0, 1000).map(fromJob),
    approved,
  };
}
export async function scheduled() {
  const now = Date.now(),
    id = randomUUID();
  const row = db
    .prepare(
      `update rules set owner=?,lease=? where id=(select id from rules where enabled=1 and due<=? and (lease is null or lease<=?) order by due limit 1) returning *`,
    )
    .get(id, now + 600000, now, now);
  if (!row) return;
  const s = JSON.parse(String(row.settings)) as Rule;
  let state = 'terminée',
    found = 0,
    matched = 0,
    prepared = 0,
    campaign: string | null = null;
  try {
    const matches = await matching(s);
    if (!db.prepare('select 1 from rules where id=? and enabled=1 and owner=?').get(row.id, id)) return;
    found = matches.found;
    matched = matches.matched;
    const chosen = matches.chosen;
    const already = db.prepare(
      'select 1 from executions e join tasks t on e.campaign=t.campaign where e.rule=? and t.application=?',
    );
    const approved = real(s)
      ? matches.approved.filter((a) => !already.get(row.id, a.id)).slice(0, s.limit)
      : [];
    const additions: Application[] = [];
    const key = (a: Application) => (s.direct ? a.email.toLowerCase() : identity(a.offerUrl));
    if (s.mode !== 'simulation') {
      const existing = new Set(
        db
          .prepare(
            s.direct
              ? "select lower(json_extract(data,'$.email')) ref from dossiers union select lower(json_extract(input,'$.email')) from drafts"
              : "select ref from dossiers union select json_extract(input,'$.offerUrl') from drafts",
          )
          .all()
          .map((row) => (s.direct ? row.ref : identity(String(row.ref)))),
      );
      for (const j of chosen) {
        if (additions.length + approved.length >= s.limit) break;
        if (!existing.has(key(j)) && !approved.some((a) => key(a) === key(j))) additions.push(j);
      }
    }
    if (matches.partial) state = 'collecte partielle';
    if ((!real(s) || unchanged(s)) && s.mode !== 'simulation' && additions.length) {
      prepare(s.profile, additions, s.aiLetters, id);
      prepared = additions.length;
      state = 'dossiers à valider';
    }
    if (real(s) && !unchanged(s)) state = 'validation expirée';
    else if (approved.length || (s.mode === 'simulation' && chosen.length)) {
      if (currentDigest() !== s.digest || !s.digest || !s.profile.name.trim())
        state = 'CV ou profil à valider';
      else {
        const items = (real(s) ? approved : chosen.slice(0, s.limit)).map((a) => payload(a, s));
        const result = enqueue({
          items,
          profile: s.profile,
          revision: workspace()?.revision,
          mode: real(s) ? 'mixed' : 'simulation',
          approved: s.approved,
          digest: s.digest,
          start: Date.now(),
          requestId: id,
          cooldown: s.cooldown,
        });
        campaign = result.id;
        prepared += result.count;
      }
    }
  } catch {
    state = 'collecte ou préparation impossible';
  } finally {
    transaction(() => {
      if (!db.prepare('select 1 from rules where id=? and owner=?').get(row.id, id)) return;
      db.prepare('insert into executions values(?,?,?,?,?,?,?,?)').run(
        id,
        row.id,
        now,
        state,
        found,
        matched,
        prepared,
        campaign,
      );
      db.prepare('update rules set state=?,due=?,last=?,lease=null,owner=null where id=?').run(
        state,
        nextTime(s.time, s.frequency, Math.max(Date.now(), now + 60000)),
        Date.now(),
        row.id,
      );
    });
  }
}
export function installSchedule(app: Express) {
  app.post('/api/rules', (req, res) => {
    try {
      res.json({ id: saveRule(req.body) });
    } catch {
      res
        .status(409)
        .json({ error: 'Vérifie les paramètres, le profil sauvegardé, le CV et les dossiers autorisés.' });
    }
  });
  app.post('/api/rules/:id/:action', (req, res) => {
    const { id, action } = req.params;
    const row = db.prepare('select * from rules where id=?').get(id);
    if (!row) return void res.sendStatus(404);
    if (action === 'run' && row.enabled && row.mode === 'simulation')
      db.prepare('update rules set due=0 where id=?').run(id);
    else if (action === 'disable') {
      db.prepare("update rules set enabled=0,state='révoquée',owner=null where id=?").run(id);
      for (const r of db.prepare('select * from executions where rule=?').all(id)) {
        if (r.campaign) control(String(r.campaign), 'stop');
        db.prepare("update drafts set state='pause' where batch=? and state='attente'").run(r.id);
      }
    } else return void res.sendStatus(403);
    res.sendStatus(204);
  });
  app.get('/api/rules', (_, res) =>
    res.json({
      rules: db.prepare('select id,name,mode,due,last,enabled,state from rules order by rowid desc').all(),
      runs: db.prepare('select * from executions order by started desc limit 50').all(),
      drafts: db
        .prepare(
          'select batch,state,count(*) n,max(updated) updated from drafts group by batch,state order by updated desc limit 80',
        )
        .all(),
      usage: usage(),
    }),
  );
  app.post('/api/prepare', (req, res) => {
    const data = z
      .object({
        profile: candidate,
        items: z.array(application).min(1).max(1000),
        ai: z.boolean(),
        id: z.string().uuid(),
      })
      .parse(req.body);
    res.json({ id: prepare(data.profile, data.items, data.ai, data.id) });
  });
  app.post('/api/prepare/:batch/:action', (req, res) => {
    const { batch, action } = req.params;
    if (!['pause', 'resume'].includes(action)) return void res.sendStatus(400);
    db.prepare('update drafts set state=? where batch=? and state=?').run(
      action === 'pause' ? 'pause' : 'attente',
      batch,
      action === 'pause' ? 'attente' : 'pause',
    );
    res.sendStatus(204);
  });
  app.get('/api/prepared', (req, res) => {
    const after = z.coerce.number().int().nonnegative().catch(0).parse(req.query.after);
    res.json(
      db
        .prepare(
          'select r.seq,d.batch,d.input,d.result,e.rule from ready r join drafts d on r.draft=d.id left join executions e on e.id=d.batch where seq>? order by seq limit 50',
        )
        .all(after),
    );
  });
  function repeat(run: () => Promise<void>, ms: number) {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await run();
      } catch {
        console.error('Planification suspendue');
      } finally {
        busy = false;
      }
    }, ms).unref();
  }
  repeat(prepareOne, 400);
  repeat(scheduled, 15000);
}
