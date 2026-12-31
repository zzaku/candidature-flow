import { manualField } from './smartChoices.js';
import type { Express, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { allowed } from './access.js';
import { smartForms } from './smart.js';
import type { Message } from './queue.js';
import { fieldDescriptor, fieldResolver } from './fieldHelp.js';
import { hash } from './store.js';
import { holdWindow, type Tracker } from './live.js';

export const chromeSelection = z
  .object({ client: z.string().uuid(), target: z.string().url().max(2000), fallback: z.boolean().optional() })
  .strict();
const coordinate = z.number().int().min(0).max(1000);
const rect = z.tuple([coordinate, coordinate, coordinate, coordinate]);
const step = z
  .object({
    client: z.string().uuid(),
    ticket: z.string().uuid(),
    url: z.string().max(2000),
    seq: z.number().int().positive(),
    descriptor: fieldDescriptor.optional(),
    notice: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    action: z.enum([
      'start',
      'identify',
      'manual',
      'remember',
      'fill',
      'upload',
      'next',
      'submit',
      'finish',
      'closed',
    ]),
    field: z
      .enum([
        'name',
        'first',
        'last',
        'email',
        'city',
        'phone',
        'letter',
        'cv',
        'cover',
        'postal',
        'address',
        'availability',
        'github',
        'linkedin',
        'portfolio',
      ])
      .optional(),
    layout: z.object({ target: rect.optional(), controls: z.array(rect).max(24) }).optional(),
    reason: z
      .enum([
        'review',
        'captcha',
        'login',
        'validation',
        'ambiguous',
        'conflict',
        'destination',
        'smart_form',
        'smart_consent',
        'smart_review',
        'smart_city',
        'smart_phone',
        'smart_step',
        'smart_choice',
        'smart_required',
        'cv_verify',
        'smart_denied',
        'smart_limit',
        'smart_closed',
        'smart_unavailable',
        'chrome_lost',
        'confirmation',
        'confirmed',
      ])
      .optional(),
    post: z.boolean().optional(),
    receipt: z.boolean().optional(),
    held: z.boolean().optional(),
  })
  .strict();
type Step = z.infer<typeof step>;
type Result = { state: string; reason: string };
type Connection = { client: string; origin: string; res: Response; ready?: boolean };
type Session = {
  connection: Connection;
  target: string;
  seq: number;
  step: (op: Step) => object;
  drop: () => void;
};
const clients = new Map<string, Connection>();
const active = new Map<string, Session>();
const windows = new Map<number, { connection: Connection; ticket: string }>();
function send(connection: Connection, data: object) {
  connection.res.write('data: ' + JSON.stringify(data) + '\n\n');
}
export function focusChrome(id: number) {
  const window = windows.get(id);
  if (!window) return false;
  send(window.connection, { kind: 'focus', ticket: window.ticket });
  return true;
}
export function installChrome(app: Express) {
  app.get('/api/chrome/events', (req, res) => {
    // The bridge is an isolated content script on the actual local app.
    if (req.headers['sec-fetch-site'] !== 'same-origin') return void res.sendStatus(403);
    const connection = { client: randomUUID(), origin: 'http://' + req.headers.host, res };
    clients.set(connection.client, connection);
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    send(connection, { kind: 'hello', client: connection.client });
    const timer = setInterval(() => res.write(': keepalive\n\n'), 12000);
    res.once('close', () => {
      clearInterval(timer);
      clients.delete(connection.client);
      for (const job of active.values()) if (job.connection === connection) job.drop();
    });
  });
  app.post('/api/chrome/ready', (req, res) => {
    const connection = clients.get(req.body?.client);
    if (!connection || connection.origin !== req.headers.origin) return void res.sendStatus(409);
    connection.ready = true;
    res.sendStatus(204);
  });
  app.get('/api/chrome/status', (_, res) =>
    res.json({ connected: [...clients.values()].some((c) => c.ready) }),
  );
  app.post('/api/chrome/step', async (req, res) => {
    const op = step.safeParse(req.body);
    if (!op.success) return void res.sendStatus(400);
    const x = op.data,
      job = active.get(x.ticket);
    if (
      !job ||
      job.connection.client !== x.client ||
      job.connection.origin !== req.headers.origin ||
      job.target !== x.url ||
      job.seq + 1 !== x.seq
    )
      return void res.sendStatus(409);
    job.seq = x.seq;
    try {
      res.json(await job.step(x));
    } catch {
      job.drop();
      res.sendStatus(409);
    }
  });
}
export function connected(client: string) {
  return !!clients.get(client)?.ready;
}
const failed = (reason: string): Result => ({ state: 'erreur avant transmission', reason });
export async function inChrome(
  m: Message,
  uuid: string | undefined,
  cv: Buffer,
  cover: Buffer,
  guard: (phase: string) => void,
  live: Tracker,
): Promise<Result> {
  const found = m.chrome && clients.get(m.chrome.client);
  if (!found?.ready || !m.chrome) return failed('chrome_lost');
  const connection = found;
  const target = m.chrome.target;
  if (smartForms(m.url, uuid)[1] !== target || !allowed(target) || !allowed(m.url))
    return failed('smart_destination');
  const p = m.profile,
    parts = p.name.trim().split(/\s+/);
  const first = p.givenName?.trim() || parts[0],
    last = p.familyName?.trim() || parts.slice(1).join(' ');
  if (
    (p.givenName || p.familyName) &&
    (!p.givenName?.trim() ||
      !p.familyName?.trim() ||
      ![first + ' ' + last, last + ' ' + first].some(
        (x) => x.toLowerCase() === parts.join(' ').toLowerCase(),
      ))
  )
    return failed('conflict');
  const resolveField = fieldResolver(p.answers);
  const values = {
    ...p.answers,
    name: p.name,
    first,
    last,
    email: p.email,
    phone: p.phone,
    city: p.city,
    letter: m.letter,
    cv,
    cover,
  };
  const ticket = randomUUID();
  guard('open');
  const opened = live.action('open');
  return new Promise<Result>((resolve, reject) => {
    let exposed = false,
      submitted = false,
      settled = false,
      held: (() => void) | undefined;
    const evidence = new Set<string>();
    let manual = '';
    let complete = opened;
    function clean() {
      clearTimeout(timeout);
      active.delete(ticket);
      windows.delete(live.id);
      held?.();
      held = undefined;
    }
    function drop() {
      clean();
      if (settled) return;
      settled = true;
      resolve(
        submitted
          ? { state: 'incertain', reason: 'confirmation' }
          : exposed
            ? { state: 'intervention', reason: 'chrome_lost' }
            : failed('chrome_lost'),
      );
    }
    let timeout = setTimeout(() => {
      if (settled) return;
      clean();
      settled = true;
      resolve(failed('chrome_timeout'));
    }, 8000);
    function operate(op: Step) {
      if (op.action === 'closed') {
        drop();
        return {};
      }
      if (settled) throw Error();
      if (op.action === 'start') {
        if (op.seq !== 1 || !allowed(target) || !allowed(m.url)) throw Error();
        try {
          guard('open');
        } catch (e) {
          clean();
          settled = true;
          reject(e);
          throw e;
        }
        clearTimeout(timeout);
        timeout = setTimeout(drop, 110000);
        return {
          ok: true,
          available: Object.entries(values)
            .filter(([, v]) => v)
            .map(([k]) => k),
        };
      }
      if (op.seq === 1) throw Error();
      if (op.action === 'finish') {
        const reason = op.reason || 'chrome_lost';
        let result: Result;
        if (submitted) {
          const verified =
            reason === 'confirmed' && op.post && op.receipt && allowed(target) && allowed(m.url);
          result = verified
            ? { state: 'confirmé web', reason: '' }
            : { state: 'incertain', reason: 'confirmation' };
        } else if (
          !exposed &&
          ['smart_denied', 'smart_limit', 'smart_closed', 'smart_unavailable', 'chrome_lost'].includes(reason)
        ) {
          result = failed(reason);
        } else
          result = {
            state: reason === 'review' && exposed ? 'prérempli' : 'intervention',
            reason: reason === 'confirmed' ? 'confirmation' : reason,
          };
        if (reason !== 'chrome_lost') complete();
        settled = true;
        clearTimeout(timeout);
        if (op.held && ['intervention', 'prérempli', 'incertain'].includes(result.state)) {
          held = holdWindow(live.id);
          // Release all file buffers when the run finishes. Only the tab handle remains.
          windows.set(live.id, { connection, ticket });
          const release = held;
          const close = () => {
            windows.delete(live.id);
            active.delete(ticket);
            release();
          };
          active.set(ticket, {
            connection,
            target,
            seq: op.seq,
            drop: close,
            step: (x) => {
              if (x.action !== 'closed') throw Error();
              close();
              return {};
            },
          });
        } else clean();
        resolve(result);
        return {};
      }
      if (submitted || op.seq > 64 || !allowed(target) || !allowed(m.url)) throw Error();
      if (op.action === 'identify') {
        if (!op.descriptor) throw Error();
        return resolveField(op.descriptor).then((key) => ({ key }));
      }
      if (op.action === 'manual' || op.action === 'remember') {
        if (!m.auto || !exposed || !evidence.has('cv')) throw Error();
        const remember = op.action === 'remember';
        const field = manualField(op.reason);
        if (remember && !op.notice) throw Error();
        const apply = !!op.notice && field === 'privacy' && !!m.choices?.(op.notice);
        if (remember || apply || manual !== field) {
          guard(remember ? 'resume' : apply ? 'fill' : 'manual');
          complete();
          complete = live.action(
            remember || apply ? 'select' : 'manual',
            remember ? 'privacy' : field,
            op.layout,
          );
          manual = remember || apply ? '' : field;
        }
        if (remember && op.notice) m.choices?.(op.notice, true);
        return { ok: true, apply };
      }
      manual = '';
      const field = op.field;
      if (op.action === 'submit') {
        if (
          !m.auto ||
          !evidence.has('email') ||
          !evidence.has('cv') ||
          (!evidence.has('letter') && !evidence.has('cover')) ||
          (!evidence.has('name') && !(evidence.has('first') && evidence.has('last')))
        )
          throw Error();
      } else if (op.action === 'next') {
        if (!exposed || live.step >= 8) throw Error();
      } else if (!field || !values[field] || (op.action === 'upload') !== Buffer.isBuffer(values[field]))
        throw Error();
      try {
        guard(op.action);
      } catch (e) {
        clean();
        settled = true;
        reject(e);
        throw e;
      }
      complete();
      complete = live.action(op.action, field, op.layout);
      if (op.action === 'next') live.step++;
      if (op.action === 'submit') submitted = true;
      exposed = true;
      if (!field || op.action === 'submit' || op.action === 'next') return { ok: true };
      evidence.add(field);
      const v = values[field];
      return Buffer.isBuffer(v) ? { value: v.toString('base64'), digest: hash(v) } : { value: v };
    }
    active.set(ticket, { connection, target, seq: 0, step: operate, drop });
    windows.set(live.id, { connection, ticket });
    send(connection, { kind: 'run', ticket, target, auto: m.auto });
  });
}
