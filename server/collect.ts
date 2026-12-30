import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db, hash, transaction } from './store.js';
import { sources, search } from './jobs.js';
import { publicFeed, localFile, datasets, type PublicSource } from './public.js';

export const provider = z.enum(['smart', 'lever', 'greenhouse', 'region', 'bpce', 'csp', 'local', 'france']);
export type Source = z.infer<typeof provider>;
export type Board = { source: Source; board: string };
export type Offer = {
  company: string;
  position: string;
  city: string;
  contract: string;
  description: string;
  source: Source;
  board: string;
  reference: string;
  sourceId?: string;
  offerUrl: string;
  published?: string;
  deadline?: string;
  expired?: boolean;
  locations?: string[];
  remote?: boolean;
  lat?: number;
  lon?: number;
  archive?: boolean;
  manual?: boolean;
  portalOnly?: boolean;
};
const registration = z.object({
  source: z.enum(['lever', 'smart', 'greenhouse']),
  board: z.string().regex(/^[\w-]{1,80}$/),
  enabled: z.boolean(),
});
export function registry() {
  return db
    .prepare(
      `select b.*,s.updated,s.state,s.error,s.retry,s.cursor,s.total,(select count(*) from listings l where l.key=s.key and l.cycle=s.cycle) as count from boards b left join syncs s on s.key=b.source||':'||b.board order by b.source,b.board`,
    )
    .all();
}
export function installRegistry(app: Express) {
  app.get('/api/boards', (_, res) => res.json(registry()));
  app.post('/api/boards', (req, res) => {
    const rows = z.array(registration).min(1).max(200).parse(req.body);
    transaction(() => {
      for (const r of rows)
        db.prepare('insert or replace into boards values(?,?,?)').run(r.source, r.board, +r.enabled);
    });
    res.json(registry());
  });
  app.post(
    '/api/import/:type',
    multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('file'),
    async (req, res, next) => {
      try {
        const type = z.enum(['csv', 'eml', 'links']).parse(req.params.type);
        if (!req.file) return void res.sendStatus(400);
        const rows = await localFile(type, req.file.buffer);
        const count = transaction(() =>
          rows.reduce(
            (n, r) =>
              n +
              Number(
                db
                  .prepare("insert or ignore into listings values('local:local',?,?,?,'local')")
                  .run(r.reference, JSON.stringify(r), Date.now()).changes,
              ),
            0,
          ),
        );
        res.json({ count });
      } catch (e) {
        next(e);
      }
    },
  );
}
const inflight = new Map<string, Promise<void>>();
const hosts = new Map<string, Promise<void>>();
function syncKey(b: Board, custom = false) {
  return b.source + ':' + b.board + (custom && b.source === 'smart' ? ':all' : '');
}
function status(key: string) {
  return db.prepare('select * from syncs where key=?').get(key);
}
export function cached(key: string) {
  const cycle = key === 'local:local' ? 'local' : String(status(key)?.cycle);
  return db
    .prepare('select data from listings where key=? and cycle=? order by ref')
    .all(key, cycle)
    .map((r) => JSON.parse(String(r.data)) as Offer);
}
async function collect(key: string, { source, board }: Board, custom: boolean, refresh: boolean) {
  const last = status(key),
    now = Date.now();
  if (
    source === 'local' ||
    source === 'france' ||
    Number(last?.retry) > now ||
    (!refresh && last?.state === 'complet' && Number(last.updated) > now - 300000)
  )
    return;
  const resume = last && last.state !== 'complet' && Number(last.cursor) > 0 && !(source in datasets);
  const cycle = resume ? String(last.cycle) : randomUUID();
  let offset = resume ? Number(last.cursor) : 0,
    previous = resume ? String(last.signature) : '',
    total = 0,
    retry = 0;
  db.prepare("insert or replace into syncs values(?,?,?,'partiel','',0,?,?,?)").run(
    key,
    offset,
    now,
    total,
    previous,
    cycle,
  );
  const write = db.prepare('insert or replace into listings values(?,?,?,?,?)');
  const existing = db.prepare('select data from listings where key=? and ref=? and cycle=?');
  function commit(rows: Offer[], finished: boolean) {
    transaction(() => {
      for (const r of rows) {
        const ref = r.sourceId || r.reference || r.offerUrl;
        if (r.source === 'bpce') {
          const previous = existing.get(key, ref, cycle);
          if (previous) {
            const old = JSON.parse(String(previous.data)) as Offer;
            r.locations = [...new Set([...(old.locations || []), ...(r.locations || [])])];
            r.city = r.locations.join(' / ');
          }
        }
        write.run(key, ref, JSON.stringify(r), Date.now(), cycle);
      }
      db.prepare('update syncs set cursor=?,updated=?,state=?,total=?,signature=? where key=?').run(
        offset,
        Date.now(),
        finished ? 'complet' : 'partiel',
        total,
        previous,
        key,
      );
      if (finished) db.prepare('delete from listings where key=? and cycle<>?').run(key, cycle);
    });
  }
  try {
    if (source === 'region' || source === 'bpce' || source === 'csp') {
      let rows: Offer[] = [];
      for await (const row of publicFeed(source)) {
        total = ++offset;
        if (!row.expired) rows.push(row);
        if (rows.length >= 400 || offset % 5000 === 0) {
          commit(rows, false);
          rows = [];
        }
      }
      commit(rows, true);
      return;
    }
    const start = Date.now();
    for (let page = 0; page < 20 && Date.now() - start < 20000; page++) {
      const url =
        sources[source](board) +
        (source === 'smart'
          ? '&offset=' + offset + (custom ? '' : '&country=fr')
          : source === 'lever'
            ? '&limit=100&skip=' + offset
            : '');
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(9000) });
      if (!r.ok) {
        const after = r.headers.get('Retry-After') || '';
        if (r.status === 429)
          retry =
            Date.now() +
            Math.max(
              1000,
              Math.min(86400000, Number(after) * 1000 || Date.parse(after) - Date.now() || 60000),
            );
        throw Error('HTTP ' + r.status);
      }
      const data = await r.json();
      const rows = data.jobs ?? data.content ?? data;
      if (!Array.isArray(rows)) throw Error('schema');
      total = Number(data.totalFound ?? data.meta?.total ?? offset + rows.length);
      const signature = hash(JSON.stringify(rows.map((r) => r.id ?? r.absolute_url ?? r.hostedUrl)));
      if (previous === signature && rows.length) throw Error('page répétée');
      if (!rows.length && offset < total) throw Error('page vide');
      previous = signature;
      offset += rows.length;
      const finished = source === 'greenhouse' || (source === 'smart' ? offset >= total : rows.length < 100);
      const jobs = search(rows, { source, board, q: '', city: '', contract: '', page: 1 }, rows.length).jobs;
      commit(jobs, finished);
      if (finished) return;
    }
    throw Error('limite atteinte');
  } catch (e) {
    const reason =
      e instanceof Error &&
      /^(HTTP \d{3}|schema|licence|page répétée|page vide|limite atteinte)$/.test(e.message)
        ? e.message
        : e instanceof SyntaxError
          ? 'réponse invalide'
          : 'connexion ou délai';
    db.prepare("update syncs set state='partiel',error=?,retry=?,updated=? where key=?").run(
      reason,
      retry,
      Date.now(),
      key,
    );
  }
}
export async function collectBoard(b: Board, custom = false, refresh = false) {
  const key = syncKey(b, custom);
  if (!inflight.has(key)) {
    const next = (hosts.get(b.source) || Promise.resolve())
      .catch(() => {})
      .then(() => collect(key, b, custom, refresh))
      .finally(() => inflight.delete(key));
    hosts.set(b.source, next);
    inflight.set(key, next);
  }
  await inflight.get(key);
  return { rows: cached(key), status: status(key), key };
}
export function boards(sources: Source[], custom = '') {
  const list = registry();
  return sources.flatMap<Board>((source) =>
    source === 'france'
      ? [{ source, board: 'api' }]
      : source in datasets || source === 'local'
        ? [{ source, board: source }]
        : custom
          ? [{ source, board: custom }]
          : list
              .filter((b) => b.enabled && b.source === source)
              .map((b) => ({ source, board: String(b.board) })),
  );
}
