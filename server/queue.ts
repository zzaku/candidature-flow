import { z } from 'zod';
import type { Express } from 'express';
import { db } from './store.js';
import { createHash } from 'node:crypto';

const message = z.object({
  id: z.string().uuid(),
  to: z.string().email(),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\r\n]+$/),
  body: z.string().trim().min(1).max(5000),
  letter: z.string().trim().min(1).max(12000),
  candidateName: z.string().trim().min(1).max(120),
  company: z.string().trim().min(1).max(160),
});
export type Message = z.infer<typeof message>;
const campaign = z.object({
  items: z.array(message).min(1).max(50),
  start: z.number().int().nonnegative(),
  mode: z.enum(['simulation', 'smtp']),
  approved: z.boolean(),
  digest: z.string(),
});
export function installQueue(
  app: Express,
  dispatch: (item: Message, cv: Buffer, simulate: boolean) => Promise<void>,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS queue (
 id INTEGER PRIMARY KEY, application TEXT, fingerprint TEXT, mode TEXT, due INTEGER, state TEXT, payload TEXT, digest TEXT, attempts INTEGER DEFAULT 0, updated INTEGER);
 CREATE TABLE IF NOT EXISTS events(job INTEGER,state TEXT,at INTEGER);
 UPDATE queue SET state='incertain' WHERE state='en cours';`);
  function cv() {
    const row = db.prepare('SELECT pdf FROM cv').get();
    if (!row) return;
    const pdf = Buffer.from(row.pdf as Uint8Array);
    return { pdf, digest: createHash('sha256').update(pdf).digest('hex') };
  }
  function record(id: number, state: string) {
    const now = Date.now();
    db.prepare(
      "UPDATE queue SET state=?,updated=?,payload=CASE WHEN ?='attente' THEN payload ELSE NULL END WHERE id=?",
    ).run(state, now, state, id);
    db.prepare('INSERT INTO events VALUES(?,?,?)').run(id, state, now);
    console.info(JSON.stringify({ job: id, state, at: now }));
  }
  app.get('/api/queue', (_, res) =>
    res.json(
      db.prepare('SELECT id,application,mode,due,state,attempts,updated FROM queue ORDER BY id DESC').all(),
    ),
  );
  app.get('/api/events', (_, res) =>
    res.json(db.prepare('SELECT * FROM events ORDER BY rowid DESC LIMIT 100').all()),
  );
  app.post('/api/stop', (_, res) => {
    for (const row of db.prepare("SELECT id FROM queue WHERE state='attente'").all())
      record(Number(row.id), 'annulé');
    res.sendStatus(204);
  });
  app.post('/api/queue', (req, res, next) => {
    const parsed = campaign.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Vérifie le profil, les adresses, les lettres et la date.' });
      return;
    }
    const { mode, items, start, approved, digest } = parsed.data;
    if (
      mode === 'smtp' &&
      (!approved || !process.env.SMTP_PASS || !process.env.SMTP_HOST || !process.env.SMTP_USER)
    ) {
      res.sendStatus(403);
      return;
    }
    if (cv()?.digest !== digest) {
      res.status(409).json({ error: 'CV manquant ou modifié. Recharge la page.' });
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      let count = 0;
      for (const m of items) {
        const key = createHash('sha256')
          .update([m.to, m.company, m.subject].join('|').toLowerCase())
          .digest('hex');
        if (
          db
            .prepare(
              "SELECT 1 FROM queue WHERE mode=? AND (fingerprint=? OR application=?) AND state IN ('attente','en cours','envoyé','incertain')",
            )
            .get(mode, key, m.id)
        )
          continue;
        const row = db
          .prepare(
            "INSERT INTO queue(application,fingerprint,mode,due,state,payload,digest,updated) VALUES(?,?,?,?,'attente',?,?,?)",
          )
          .run(m.id, key, mode, start, JSON.stringify(m), digest, Date.now());
        record(Number(row.lastInsertRowid), 'attente');
        count++;
      }
      db.exec('COMMIT');
      res.json({ count });
    } catch (e) {
      db.exec('ROLLBACK');
      next(e);
    }
  });
  let busy = false;
  async function tick() {
    if (busy) return;
    const sent = db
      .prepare(
        "SELECT count(*) n FROM queue WHERE mode='smtp' AND state IN ('envoyé','incertain') AND updated>?",
      )
      .get(Date.now() - 86400000);
    const allow = Number(sent?.n) < Number(process.env.SMTP_DAILY_LIMIT || 5);
    const row = db
      .prepare(
        "SELECT * FROM queue WHERE state='attente' AND due<=? AND (mode='simulation' OR ?=1) ORDER BY due,id LIMIT 1",
      )
      .get(Date.now(), Number(allow));
    if (!row) return;
    const id = Number(row.id),
      document = cv();
    if (!document || document.digest !== row.digest) {
      record(id, 'CV modifié');
      return;
    }
    busy = true;
    try {
      db.prepare('UPDATE queue SET attempts=attempts+1 WHERE id=?').run(id);
      record(id, 'en cours');
      await dispatch(JSON.parse(String(row.payload)), document.pdf, row.mode === 'simulation');
      record(id, row.mode === 'simulation' ? 'simulé' : 'envoyé');
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'EDNS' || code === 'ECONNECTION') {
        if (Number(row.attempts) < 2) {
          db.prepare('UPDATE queue SET due=?,payload=? WHERE id=?').run(Date.now() + 60000, row.payload, id);
          record(id, 'attente');
        } else record(id, 'échec');
      } else record(id, 'incertain');
    } finally {
      busy = false;
    }
  }
  setInterval(() => tick().catch(() => console.error('Erreur worker')), 2000).unref();
}
