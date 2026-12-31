import { batchChoices } from './smartChoices.js';
import { z } from 'zod';
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { db, documentVersion, hash, transaction, workspace, sync } from './store.js';
import { verifiedBPCE } from './bpce.js';
import { chromeSelection, connected } from './chrome.js';
import { bpceChoices } from '../shared/bpce.js';
import { reviewed } from './bpceNotices.js';
import { allowed } from './access.js';
import { identity as offerIdentity } from '../shared/identity.js';
import { posting, bpceId, bpceForm } from '../shared/posting.js';
import { refused, validEmail } from '../shared/contact.js';
import type { CandidateProfile, Application } from '../src/types.js';
import { readBackup, profile as candidate } from '../src/lib/backup.js';
import { capacity, heldWindows, isFormOpen, installLive, track, type Tracker } from './live.js';
import { windowLimit } from '../shared/live.js';

const day = 86400000;
function setting(name: string, initial: number, max: number) {
  const n = Number(process.env[name] ?? initial);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw Error('Paramètre invalide ' + name);
  return n;
}
const limit = setting('SMTP_DAILY_LIMIT', 5, 1000),
  cooldown = setting('SPONTANEOUS_DAYS', 90, 3650);
setting('SMTP_PORT', 587, 65535);
const line = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n]+$/);
const message = z.object({
  id: z.string().uuid(),
  to: z.string().default(''),
  subject: line.optional().default('Candidature'),
  body: z.string().max(5000).default(''),
  letter: z.string().trim().min(1).max(12000),
  candidateName: line,
  company: line,
  kind: z.enum(['offer', 'spontaneous']).optional(),
  url: z.string().max(2000).default(''),
  resume: z.boolean().default(false),
  auto: z.boolean().default(false),
  reuseNotice: z.boolean().optional(),
  bpce: bpceChoices.optional(),
  chrome: chromeSelection.optional(),
  followup: z.number().int().positive().optional(),
  validated: z.boolean().default(false),
  channel: z.enum(['smtp', 'web']).optional(),
  deadline: z.number().optional(),
});
export type Message = z.infer<typeof message> & {
  choices?: ReturnType<typeof batchChoices>;
  profile: CandidateProfile;
  snapshot: string;
  detected?: boolean;
  proof?: unknown;
};
const input = z.object({
  items: z.array(z.unknown()).min(1).max(2000),
  start: z.number().int().nonnegative().max(8640000000000000),
  mode: z.enum(['simulation', 'smtp', 'web', 'mixed']),
  approved: z.boolean(),
  digest: z.string(),
  revision: z.string().optional(),
  profile: z.unknown().optional(),
  requestId: z.string().uuid().optional(),
  cooldown: z.number().int().min(1).max(3650).optional(),
  parallelism: z.number().int().min(1).max(3).default(1),
});
type Batch = z.input<typeof input>;
type Row = {
  id: number;
  application: string;
  campaign: string;
  mode: string;
  due: number;
  state: string;
  owner: string;
  lease: number;
  attempts: number;
  exposed: number;
  committed: number;
  payload: string;
  reason: string;
  phase: string;
};
const task = (id: number) => db.prepare('select * from tasks where id=?').get(id) as unknown as Row;
function cv() {
  const row = db.prepare('select pdf from cv').get();
  if (row) {
    const pdf = Buffer.from(row.pdf as Uint8Array);
    return { pdf, digest: hash(pdf) };
  }
}
function record(id: number, state: string, reason: string, phase: string, finish = true) {
  const now = Date.now(),
    row = task(id);
  db.prepare(
    'update tasks set state=?,reason=?,phase=?,updated=?,owner=case when ? then null else owner end,lease=case when ? then null else ? end where id=?',
  ).run(state, reason, phase, now, +finish, +finish, now + 120000, id);
  db.prepare('insert into history(job,state,phase,reason,at,correlation) values(?,?,?,?,?,?)').run(
    id,
    state,
    phase,
    reason,
    now,
    row.owner,
  );
  if (row.owner && finish)
    db.prepare('update attempts set ended=?,state=? where id=?').run(now, state, row.owner);
  if (finish)
    db.prepare(
      "update campaigns set state='terminée' where id=? and state='active' and not exists(select 1 from tasks where campaign=? and (owner is not null or state='attente'))",
    ).run(row.campaign, row.campaign);
}
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');
const freeze = (a?: Application) => (a ? hash(JSON.stringify(a)) : '');
const getPlan = (id: string) => db.prepare('select * from campaigns where id=?').get(id)!;
const blocked = (a: Application) => a.emailOptOut || refused(a.description + ' ' + a.notes);
function eligible(
  m: z.output<typeof message>,
  a: Application | undefined,
  mode: string,
  profile: CandidateProfile,
) {
  if (m.followup) {
    const original = task(m.followup);
    if (
      mode !== 'smtp' ||
      !original ||
      original.application !== m.id ||
      original.mode !== 'smtp' ||
      original.state !== 'accepté SMTP' ||
      !original.payload
    )
      return 'unverified';
    const old: Message = JSON.parse(original.payload);
    if (
      old.followup ||
      old.to !== m.to ||
      old.url !== m.url ||
      old.company !== m.company ||
      old.letter !== m.letter ||
      old.kind !== m.kind ||
      old.candidateName !== m.candidateName ||
      old.profile.email !== profile?.email
    )
      return 'approval_changed';
  }
  if (mode === 'simulation' && m.channel === 'web') return '';
  if (mode !== 'web' && (!validEmail(m.to) || !m.body.trim())) return 'recipient';
  if (mode === 'simulation') return '';
  if (
    !profile ||
    !profile.name?.trim() ||
    profile.name.trim() !== m.candidateName ||
    !validEmail(profile.email) ||
    !a ||
    (m.followup ? a.status !== 'sent' || !a.sentAt : a.status !== 'ready' || !!a.sentAt) ||
    a.company.trim() !== m.company ||
    a.kind !== m.kind ||
    a.letter.trim() !== m.letter ||
    m.url !== (a.offerUrl || '')
  )
    return 'approval_changed';
  if (
    /\[(?:nom|poste|entreprise|a completer)|\{\{|lorem ipsum/i.test(m.letter) ||
    !fold(m.letter).includes(fold(m.company)) ||
    (a.position && !fold(m.letter).includes(fold(a.position)))
  )
    return 'letter_review';
  if (m.chrome) {
    if (
      mode !== 'web' ||
      !posting(m.url) ||
      new URL(m.url).hostname !== 'jobs.smartrecruiters.com' ||
      !allowed(m.url) ||
      !allowed(m.chrome.target)
    )
      return 'destination';
    if (!m.chrome.fallback && !connected(m.chrome.client)) return 'chrome_lost';
  }
  if (bpceId(m.url)) {
    const ad = verifiedBPCE(m.url, a.reference);
    const actual = bpceForm(m.url);
    if (!allowed(m.url) || (actual && !allowed(actual))) return 'destination';
    if (m.auto && (!actual || !m.bpce)) return 'choices';
    if (mode !== 'web' || !ad || ad.company !== a.company || ad.position !== a.position) return 'unverified';
  } else if (a.manual) return 'unverified';
  if (a.deadline && Date.parse(a.deadline) <= Date.now()) return 'expired';
  if (mode === 'web') return m.kind === 'offer' && posting(m.url) ? '' : 'unknown_site';
  if (
    blocked(a) ||
    m.to !== a.email.trim() ||
    m.to.toLowerCase() === profile.email.toLowerCase() ||
    !m.validated ||
    /^(?:support|dpo|privacy|rgpd|helpdesk|no.?reply)@/i.test(m.to)
  )
    return 'refused';
  if (m.kind === 'offer' && !posting(m.url)) return 'unverified';
  return '';
}
export function enqueue(batch: Batch) {
  const b = input.parse(batch);
  return transaction(() => {
    const id = b.requestId || randomUUID(),
      now = Date.now();
    if (getPlan(id)) return { id, count: 0, excluded: ['replay'] };
    if (cv()?.digest !== b.digest) throw Error('cv_changed');
    const current = workspace(),
      profile = candidate.safeParse(b.profile).data ?? (b.profile as CandidateProfile);
    if (
      b.mode !== 'simulation' &&
      (!b.approved ||
        !current ||
        current.revision !== b.revision ||
        JSON.stringify(current.profile) !== JSON.stringify(profile))
    )
      throw Error('approval_changed');
    const applications = new Map<string, Application>(
      (current?.applications ?? []).map((a: Application) => [a.id, a]),
    );
    const version = documentVersion('profile', JSON.stringify(profile || {}));
    db.prepare(
      'insert into campaigns(id,state,started,digest,profile,expires,parallelism) values(?,?,?,?,?,?,?)',
    ).run(id, 'active', now, b.digest, version, b.start + 30 * day, b.parallelism);
    const excluded: string[] = [];
    let count = 0;
    for (const [index, item] of b.items.entries()) {
      const parsed = message.safeParse(item),
        m = parsed.success ? parsed.data : null;
      const a = m ? applications.get(m.id) : undefined;
      const mode = b.mode === 'mixed' ? m?.channel || 'web' : b.mode;
      const ref = m && m.kind !== 'spontaneous' && posting(m.url)?.api;
      const identity = m?.followup ? 'followup:' + m.followup : m ? ref || 'employer:' + fold(m.company) : '';
      let reason = m ? eligible(m, a, mode, profile) : 'invalid';
      if (
        !reason &&
        m?.bpce &&
        (!m.auto ||
          mode !== 'web' ||
          !bpceForm(m.url) ||
          !reviewed(id, current.revision, m.id, m.bpce.digest))
      )
        reason = 'choices';
      if (!reason && m?.followup) {
        if (b.start < now || b.start > now + 90 * day) reason = 'expired';
        if (
          db
            .prepare(
              "select 1 from tasks where identity=? and state not in ('exclu','doublon','expiré','annulé','erreur avant transmission')",
            )
            .get(identity)
        )
          reason = 'duplicate';
      }
      const legacy = m ? hash([m.to, m.company, m.subject].join('|').toLowerCase()) : '';
      if (
        !reason &&
        m &&
        !m.followup &&
        db
          .prepare(
            `select 1 from tasks where (identity=? or application=? or (campaign='v1' and identity=?)) and
 ((?='simulation' and mode='simulation' and (state in ('attente','préparation','prêt') or campaign=?)) or
 (?<>'simulation' and mode<>'simulation' and (state in ('attente','préparation','prêt','envoi engagé','prérempli','incertain','intervention') or
 (state in ('accepté SMTP','confirmé web','confirmé manuellement','envoyé') and (?=1 or updated>?)))))`,
          )
          .get(
            identity,
            m.id,
            legacy,
            mode,
            id,
            mode,
            +!!ref,
            now - Math.max(cooldown, b.cooldown || 0) * day,
          )
      )
        reason = 'duplicate';
      if (
        !reason &&
        m &&
        mode === 'smtp' &&
        current?.applications.some(
          (other: Application) =>
            other.emailOptOut &&
            (other.detectedEmail?.toLowerCase() === m.to.toLowerCase() ||
              (m.kind === 'spontaneous' && fold(other.company) === fold(m.company))),
        )
      )
        reason = 'refused';
      const state =
        reason === 'duplicate' ? 'doublon' : reason === 'expired' ? 'expiré' : reason ? 'exclu' : 'attente';
      if (reason) excluded.push(reason);
      else count++;
      const packet =
        m && !reason
          ? JSON.stringify({
              ...m,
              profile,
              snapshot: freeze(a),
              deadline: a?.deadline ? Date.parse(a.deadline) : undefined,
              detected: !!a?.detectedEmail && a.detectedEmail === m.to,
              proof: a
                ? {
                    type: a.detectedEmail === m.to ? 'détectée et validée' : 'saisie validée',
                    source: a.offerUrl || a.website,
                    at: now,
                    excerpt: (a.description || '').slice(0, 240),
                    restrictions: a.emailOptOut,
                  }
                : undefined,
            })
          : null;
      const result = db
        .prepare(
          `insert into tasks(campaign,application,identity,mode,company,due,state,reason,phase,updated,letter,payload,bucket) values(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          m?.id ?? null,
          identity,
          mode,
          m?.company ?? '',
          b.start,
          state,
          reason,
          'validation',
          now,
          m ? documentVersion('letter', m.letter) : null,
          packet,
          Math.floor(index / 50),
        );
      db.prepare('insert into history(job,state,reason,phase,at) values(?,?,?,?,?)').run(
        result.lastInsertRowid,
        state,
        reason,
        'validation',
        now,
      );
    }
    if (!count) db.prepare("update campaigns set state='terminée' where id=?").run(id);
    return { id, count, excluded };
  });
}
export function quota() {
  const now = Date.now();
  const charges = db
    .prepare("select charged from tasks where mode='smtp' and charged>? order by charged")
    .all(now - day);
  const reserved = Number(
    db
      .prepare("select count(*) n from tasks where mode='smtp' and owner is not null and charged is null")
      .get()?.n,
  );
  const used = charges.length;
  return {
    limit,
    used,
    reserved,
    remaining: Math.max(0, limit - used - reserved),
    next: used >= limit ? Number(charges[used - limit].charged) + day : now + 1000,
  };
}
export function control(id: string, action: string) {
  transaction(() => {
    const ids =
      id === 'all'
        ? db
            .prepare("select id from campaigns where state in ('active','pause')")
            .all()
            .map((r) => String(r.id))
        : [id];
    for (const key of ids) {
      const plan = getPlan(key);
      if (!plan || !['active', 'pause'].includes(String(plan.state))) continue;
      const target = action === 'stop' ? 'arrêtée' : action === 'pause' ? 'pause' : 'active';
      db.prepare('update campaigns set state=? where id=?').run(target, key);
      for (const r of db
        .prepare("select id from tasks where campaign=? and (state='attente' or owner is not null)")
        .all(key)) {
        const t = task(Number(r.id));
        if (action === 'stop' && !t.owner) record(t.id, 'annulé', 'stop', 'control');
        else
          db.prepare('insert into history(job,state,reason,phase,at) values(?,?,?,?,?)').run(
            t.id,
            t.state,
            target,
            'control',
            Date.now(),
          );
      }
    }
  });
}
function reserve(cap: number) {
  return transaction(() => {
    const now = Date.now();
    for (const r of db.prepare('select id from tasks where lease<=?').all(now)) {
      const t = task(Number(r.id)),
        stopped = getPlan(t.campaign).state === 'arrêtée';
      record(t.id, t.exposed ? 'incertain' : stopped ? 'annulé' : 'attente', 'lease_expired', t.phase);
    }
    const q = quota();
    if (!q.remaining) {
      for (const r of db
        .prepare("select id from tasks where state='attente' and mode='smtp' and due<=?")
        .all(now)) {
        db.prepare('update tasks set due=? where id=?').run(q.next, r.id);
        record(Number(r.id), 'attente', 'quota', 'smtp');
      }
    }
    // Reserve inside the same transaction as the lease. Only one web batch
    // at a time, plus one independent serial lane for SMTP and simulations.
    const running = db.prepare('select mode,campaign from tasks where owner is not null').all();
    const web = running.filter((t) => t.mode === 'web');
    const batch = web[0]?.campaign ?? null;
    const windows = web.length < cap && web.length + heldWindows() < windowLimit;
    const found = db
      .prepare(
        `select t.id from tasks t join campaigns c on c.id=t.campaign
         where c.state='active' and t.state='attente' and t.owner is null and t.due<=?
         and ((t.mode='web' and ? and c.parallelism>? and (? is null or t.campaign=?))
              or (t.mode<>'web' and ?))
         order by t.due,t.id limit 1`,
      )
      .get(now, +windows, web.length, batch, batch, +(running.length === web.length));
    if (!found) return;
    const owner = randomUUID(),
      id = Number(found.id);
    db.prepare('update tasks set owner=?,attempts=attempts+1 where id=?').run(owner, id);
    db.prepare("insert into attempts values(?,?,?,null,'préparation')").run(owner, id, now);
    record(id, 'préparation', '', 'preflight', false);
    return task(id);
  });
}
type Guard = (phase: string) => void;
type Outcome = { state: string; reason: string } | void;
class Halt extends Error {}
export function worker(
  dispatch: (
    m: Message,
    cv: Buffer,
    simulate: boolean,
    guard: Guard,
    web: boolean,
    live?: Tracker,
  ) => Promise<Outcome>,
  available: () => number = () => 3,
) {
  return () => {
    const row = reserve(available());
    if (row) return execute(row);
  };
  async function execute(row: Row) {
    const id = row.id,
      live = row.mode === 'web' ? track(id) : undefined,
      m: Message = JSON.parse(row.payload);
    if (row.mode === 'web' && m.auto && m.reuseNotice)
      m.choices = batchChoices(row.campaign, m.company, m.url);
    function guard(phase: string) {
      transaction(() => {
        const t = task(id),
          plan = getPlan(t.campaign);
        if (t.owner !== row!.owner || t.lease <= Date.now()) throw new Halt('lease_expired');
        if (plan.state !== 'active') throw new Halt('paused');
        if (Number(plan.expires) <= Date.now() || (m.deadline && m.deadline <= Date.now()))
          throw new Halt('expired');
        if (cv()?.digest !== plan.digest) throw new Halt('cv_changed');
        if (t.mode !== 'simulation') {
          const current = workspace();
          if (
            t.mode === 'smtp' &&
            current?.applications.some(
              (x: Application) =>
                x.emailOptOut &&
                (x.detectedEmail?.toLowerCase() === m.to.toLowerCase() ||
                  (m.kind === 'spontaneous' && fold(x.company) === fold(m.company))),
            )
          )
            throw new Halt('refused');
          if (
            !current ||
            hash('profile' + JSON.stringify(current.profile)) !== plan.profile ||
            freeze(current.applications.find((a: Application) => a.id === m.id)) !== m.snapshot
          )
            throw new Halt('approval_changed');
        }
        if (t.mode === 'web' && m.chrome) {
          if (!allowed(m.url) || !allowed(m.chrome.target)) throw new Halt('destination');
          if (phase === 'fallback' && (!m.chrome.fallback || t.exposed || t.committed))
            throw new Halt('approval_changed');
          if (phase === 'submit' && (!m.auto || t.committed)) throw new Halt('approval_changed');
        }
        if (t.mode === 'web' && bpceId(m.url)) {
          const form = bpceForm(m.url);
          const saved = workspace().applications.find((a: Application) => a.id === m.id);
          const ad = verifiedBPCE(m.url, saved?.reference);
          if (!allowed(m.url) || (form && !allowed(form))) throw new Halt('destination');
          if (!ad || ad.company !== saved.company || ad.position !== saved.position)
            throw new Halt('unverified');
          if (phase === 'submit' && (!m.auto || !m.bpce || !form || t.committed)) throw new Halt('choices');
        }
        const final = ['smtp', 'submit'].includes(phase);
        const effect = final || ['fill', 'upload', 'next'].includes(phase);
        if (effect)
          db.prepare(
            'update tasks set exposed=1,committed=max(committed,?),charged=case when ? then ? else charged end where id=?',
          ).run(+final, +(phase === 'smtp'), Date.now(), id);
        record(id, final ? 'envoi engagé' : 'prêt', '', phase, false);
      });
    }
    try {
      guard('ready');
      const result = await dispatch(m, cv()!.pdf, row.mode === 'simulation', guard, row.mode === 'web', live);
      transaction(() => {
        const t = task(id);
        if (t.owner !== row.owner) return;
        const state =
          result?.state ??
          (row.mode === 'simulation' ? 'simulé' : t.committed ? 'accepté SMTP' : 'intervention');
        record(id, state, result?.reason || '', t.phase);
      });
    } catch (e) {
      transaction(() => {
        const t = task(id);
        if (t.owner !== row.owner) return;
        const x = e as { code?: string; responseCode?: number; command?: string };
        const status = x.responseCode || 0;
        const dns = x.code === 'EDNS',
          auth = x.code === 'EAUTH' || status === 535;
        const temporary = status >= 400 && status < 500;
        const known = dns || auth || temporary || status >= 500 || x.command === 'CONN';
        const safe = !t.exposed || (t.mode === 'smtp' && known);
        const plan = getPlan(row.campaign);
        if (safe) db.prepare('update tasks set exposed=0,committed=0,charged=null where id=?').run(id);
        const reason =
          e instanceof Halt
            ? e.message
            : dns
              ? 'dns'
              : auth
                ? 'auth'
                : temporary
                  ? 'temporary'
                  : status >= 500
                    ? 'refused'
                    : x.code === 'PDF'
                      ? 'pdf'
                      : x.code === 'CONFIG'
                        ? 'config'
                        : x.code === 'CLOSED'
                          ? 'expired'
                          : x.code === 'CONTACT'
                            ? 'refused'
                            : safe
                              ? 'connection'
                              : 'unknown';
        if (!safe) return record(id, 'incertain', reason, t.phase);
        if (plan.state === 'arrêtée') return record(id, 'annulé', 'stop', t.phase);
        if (reason === 'expired') return record(id, 'expiré', reason, t.phase);
        if (
          reason === 'paused' ||
          (!auth && (dns || temporary || x.command === 'CONN') && row.attempts < 3)
        ) {
          db.prepare('update tasks set due=? where id=?').run(
            Date.now() + Math.floor((30000 + Math.random() * 15000) * 2 ** Math.min(3, row.attempts)),
            id,
          );
          return record(id, 'attente', reason, t.phase);
        }
        record(id, e instanceof Halt ? 'intervention' : 'erreur avant transmission', reason, t.phase);
      });
    } finally {
      if (live) {
        const final = task(id);
        live.finish(final.state, final.reason);
      }
    }
  }
}
const fields =
  "t.id,t.application,t.campaign,t.mode,t.due,t.state,t.reason,t.phase,t.attempts,t.updated,t.company,t.exposed,case when t.identity like 'followup:%' then 1 else 0 end as followup,c.state as status";
export function installQueue(app: Express, dispatch: Parameters<typeof worker>[0]) {
  installLive(app);
  app.get('/api/workspace', (_, res) => res.json(workspace()));
  app.post('/api/workspace', (req, res) => {
    try {
      const value = readBackup(JSON.stringify({ ...req.body, version: 1 }));
      if (
        !value.applications ||
        new Set(value.applications.map((a) => a.id)).size !== value.applications.length
      )
        throw Error();
      // A second tab may have added offers. Only an unchanged local snapshot
      // may import an exact prefix of new offers, never a modification or deletion.
      if (
        req.body.acceptAdditions === true &&
        !req.body.archive &&
        req.body.base &&
        hash(JSON.stringify(value)) === req.body.base
      ) {
        const saved = workspace();
        const extra = (saved?.applications.length ?? 0) - value.applications.length;
        if (
          extra > 0 &&
          !saved.preferences &&
          hash(JSON.stringify({ profile: saved.profile, applications: saved.applications.slice(extra) })) ===
            req.body.base
        ) {
          const additions: Application[] = saved.applications.slice(0, extra);
          const known = new Set(value.applications.map((a) => offerIdentity(a.offerUrl)));
          for (const a of additions) {
            const key = offerIdentity(a.offerUrl);
            if (
              a.kind !== 'offer' ||
              !key ||
              known.has(key) ||
              a.sentAt ||
              !['ready', 'draft'].includes(a.status)
            )
              throw Error();
            known.add(key);
          }
          return void res.json({ additions });
        }
      }
      const revision = sync(
        { ...value, applications: value.applications, preferences: req.body.preferences },
        req.body.base,
        req.body.archive ? readBackup(JSON.stringify({ ...req.body.archive, version: 1 })) : undefined,
      );
      res.json({ revision, count: value.applications.length });
    } catch {
      res.status(409).json({ error: 'Sauvegarde différente ou invalide. Vérifie la copie dans Sessions.' });
    }
  });
  app.get('/api/queue', (_, res) =>
    res.json(
      db
        .prepare('select ' + fields + ' from tasks t join campaigns c on c.id=t.campaign order by t.id desc')
        .all(),
    ),
  );
  app.get('/api/events', (req, res) => {
    const cursor = z.coerce.number().int().nonnegative().catch(0).parse(req.query.after);
    const events = db.prepare('select * from history where seq>? order by seq limit 200').all(cursor);
    const ids = [...new Set(events.map((e) => Number(e.job)))];
    const tasks = ids.length
      ? db
          .prepare(
            'select ' +
              fields +
              ' from tasks t join campaigns c on c.id=t.campaign where t.id in (' +
              ids.map(() => '?').join(',') +
              ')',
          )
          .all(...ids)
      : [];
    res.json({ tasks, events, cursor: events.at(-1)?.seq ?? cursor, quota: quota() });
  });
  app.get('/api/sessions/:id/diagnostic', (req, res) => {
    res
      .attachment('diagnostic.json')
      .json(
        db
          .prepare(
            `select t.id,t.mode,h.state,h.reason,h.phase,h.at-c.started as elapsed,h.correlation from history h join tasks t on h.job=t.id join campaigns c on t.campaign=c.id where c.id=? order by seq`,
          )
          .all(req.params.id),
      );
  });
  app.post('/api/sessions/:id/:action', (req, res) => {
    const { id, action } = req.params;
    if (!['pause', 'resume', 'stop'].includes(action)) return void res.sendStatus(400);
    control(id, action);
    res.sendStatus(204);
  });
  app.post('/api/tasks/clear-smart-openings', (req, res) => {
    const data = z
      .object({ verified: z.literal(true), ids: z.array(z.number().int().positive()).min(1).max(2000) })
      .safeParse(req.body);
    if (!data.success) return void res.sendStatus(400);
    const cleared = transaction(() => {
      const ids = new Set(data.data.ids);
      const applications: Application[] = workspace()?.applications ?? [];
      const ready = new Map(
        applications.filter((a) => a.status === 'ready' && !a.sentAt).map((a) => [a.id, a.offerUrl]),
      );
      for (const id of ids) {
        const t = task(id);
        if (
          !t ||
          t.mode !== 'web' ||
          t.state !== 'intervention' ||
          t.reason !== 'ambiguous' ||
          t.phase !== 'open' ||
          t.exposed ||
          t.committed ||
          t.owner ||
          isFormOpen(id)
        )
          return false;
        const link = ready.get(t.application);
        if (
          !link ||
          !posting(link) ||
          new URL(link).hostname !== 'jobs.smartrecruiters.com' ||
          JSON.parse(t.payload).url !== link
        )
          return false;
      }
      for (const id of ids) record(id, 'annulé', 'manual', 'review');
      return true;
    });
    if (!cleared)
      return void res.status(409).json({
        error:
          'Ferme les anciens formulaires et vérifie les dossiers sélectionnés. Aucune tentative modifiée.',
      });
    res.sendStatus(204);
  });
  app.post('/api/tasks/:id/resolve', (req, res) => {
    const t = task(Number(req.params.id));
    if (
      !t ||
      !['intervention', 'incertain', 'prérempli'].includes(t.state) ||
      !['sent', 'clear'].includes(req.body.action) ||
      req.body.verified !== true
    )
      return void res.sendStatus(409);
    transaction(() =>
      record(t.id, req.body.action === 'sent' ? 'confirmé manuellement' : 'annulé', 'manual', 'review'),
    );
    res.sendStatus(204);
  });
  app.post('/api/stop', (_, res) => {
    db.exec(
      "update rules set enabled=0,state='arrêtée';update drafts set state='pause' where state='attente'",
    );
    control('all', 'stop');
    res.sendStatus(204);
  });
  app.post('/api/queue', (req, res) => {
    const p = input.safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: 'Lot ou échéance invalide.', code: 'invalid' });
    const b = p.data;
    if (
      b.mode !== 'simulation' &&
      (!b.approved ||
        (b.mode !== 'web' && (!process.env.SMTP_PASS || !process.env.SMTP_HOST || !process.env.SMTP_USER)))
    )
      return void res.status(403).json({ error: 'Configuration ou autorisation manquante.', code: 'config' });
    try {
      const result = enqueue(b);
      res.json(b.requestId ? result : { count: result.count });
    } catch (e) {
      res.status(409).json({
        error: 'CV, profil ou sélection modifiés. Vérifie puis valide à nouveau.',
        code: e instanceof Error && e.message === 'cv_changed' ? 'cv_changed' : 'approval_changed',
      });
    }
  });
  const tick = worker(dispatch, capacity);
  const unavailable = () => console.error('Worker indisponible');
  setInterval(() => {
    try {
      for (let i = 0; i < 4; i++) {
        const work = tick();
        if (!work) break;
        void work.catch(unavailable);
      }
    } catch {
      unavailable();
    }
  }, 750).unref();
}
