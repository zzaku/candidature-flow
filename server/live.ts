import { availableParallelism, loadavg, freemem, totalmem } from 'node:os';
import type { Express, Response } from 'express';
import { fields, type Action, type Board, type Field, type Layout, type Run } from '../shared/live.js';

// Machine pressure only reduces the candidate's configured cap.
export function capacity(free = freemem() / totalmem(), load = loadavg()[0] / availableParallelism()) {
  if (free < 0.015 && load > 1.3) return 1;
  return load > 1.5 || (free < 0.04 && load > 0.8) ? 2 : 3;
}
const recentErrors: Run[] = [];
let sequence = 0;
export function errorHistory() {
  while (recentErrors.length && recentErrors.at(-1)!.result!.at < Date.now() - 86400000) recentErrors.pop();
  return recentErrors;
}
const clients = new Set<Response>();
const runs = new Map<number, Run>();
const held = new Set<number>();
const expiry = new Map<number, NodeJS.Timeout>();
function forget(id: number) {
  clearTimeout(expiry.get(id));
  expiry.delete(id);
  runs.delete(id);
}
export function isFormOpen(id: number) {
  return held.has(id);
}
export function heldWindows() {
  return held.size;
}
function snapshot(): Board {
  return { runs: [...runs.values()], held: [...held], capacity: capacity() };
}
function send(res: Response, message: string) {
  // Never queue a backlog for a slow tab. Catch up with one complete snapshot.
  if (res.destroyed || res.writableNeedDrain) return;
  if (!res.write(message)) {
    const current = revision;
    res.once('drain', () => {
      if (current !== revision) send(res, 'data: ' + JSON.stringify(snapshot()) + '\n\n');
    });
  }
}
let revision = 0;
function broadcast() {
  revision++;
  if (!clients.size) return;
  const message = 'data: ' + JSON.stringify(snapshot()) + '\n\n';
  for (const client of clients) send(client, message);
}
export function holdWindow(id: number) {
  held.add(id);
  broadcast();
  return () => {
    held.delete(id);
    broadcast();
  };
}
export function installLive(app: Express) {
  app.get('/api/live/errors', (_, res) => res.json(errorHistory()));
  app.delete('/api/live/errors', (_, res) => {
    recentErrors.length = 0;
    res.sendStatus(204);
  });
  app.get('/api/live', (_, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-store, no-transform',
    });
    clients.add(res);
    res.once('close', () => clients.delete(res));
    send(res, 'retry: 1500\ndata: ' + JSON.stringify(snapshot()) + '\n\n');
  });
  setInterval(() => {
    for (const client of clients) send(client, ': keepalive\n\n');
  }, 15000).unref();
}
export function track(id: number) {
  const busy = new Set([...runs.values()].filter((r) => !r.result).map((r) => r.slot));
  let slot = 0,
    seq = 0;
  while (busy.has(slot)) slot++;
  const run: Run = { id, slot, started: Date.now(), frames: [] };
  forget(id);
  runs.set(id, run);
  broadcast();
  return {
    id,
    slot,
    step: 1,
    action(action: Action, key?: string, layout?: Layout) {
      const field = key && Object.hasOwn(fields, key) ? (key as Field) : undefined;
      const frame = { seq: ++seq, at: Date.now(), step: this.step, action, field, layout, done: false };
      run.frames.push(frame);
      if (run.frames.length > 24) run.frames.shift();
      broadcast();
      return () => {
        frame.done = true;
        broadcast();
      };
    },
    finish(state: string, reason: string) {
      if (runs.get(id) !== run) return;
      run.result = { state, reason, at: Date.now() };
      if (['intervention', 'incertain', 'erreur avant transmission'].includes(state) && run.frames.length) {
        // No application, company, job identifier, absolute field values or page content.
        const entry = structuredClone(run);
        entry.id = --sequence;
        entry.slot = 0;
        errorHistory().unshift(entry);
        recentErrors.splice(20);
      }
      expiry.set(
        id,
        setTimeout(() => {
          forget(id);
          broadcast();
        }, 120000).unref(),
      );
      if (expiry.size > 3) forget(expiry.keys().next().value!);
      broadcast();
    },
  };
}
export type Tracker = ReturnType<typeof track>;
