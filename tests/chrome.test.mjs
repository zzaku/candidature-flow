import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { connected, inChrome, installChrome } from '../server/chrome.ts';
import { track } from '../server/live.ts';
import { smartForms } from '../server/smart.ts';

const url = 'https://jobs.smartrecruiters.com/Example/502';
const uuid = 'aaaaaaaa-aaaa-4444-aaaa-000000000502';
const target = smartForms(url, uuid)[1];

async function bridge(t, viaVite = false) {
  const app = express();
  app.use(express.json());
  installChrome(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const api = 'http://127.0.0.1:' + server.address().port;
  const previous = process.env.AUTHORIZED_APPLICATION_URLS;
  process.env.AUTHORIZED_APPLICATION_URLS = [url, target].join(',');
  t.after(() => {
    if (previous === undefined) delete process.env.AUTHORIZED_APPLICATION_URLS;
    else process.env.AUTHORIZED_APPLICATION_URLS = previous;
    server.closeAllConnections();
    server.close();
  });
  let origin = api;
  if (viaVite) {
    const { createServer } = await import('vite');
    const { default: config } = await import('../vite.config.ts');
    const rule = config.server.proxy['/api'];
    const vite = await createServer({
      configFile: false,
      appType: 'custom',
      server: {
        host: '127.0.0.1',
        hmr: false,
        watch: null,
        proxy: { '/api': typeof rule === 'string' ? api : { ...rule, target: api } },
      },
    });
    t.after(() => vite.close());
    vite.httpServer.listen(0, '127.0.0.1');
    await once(vite.httpServer, 'listening');
    origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  }
  const stream = origin + '/api/chrome/events';
  assert.equal((await fetch(stream)).status, 403);
  const res = await fetch(stream, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  let data = '';
  async function receive() {
    while (!data.includes('\n\n')) {
      const next = await reader.read();
      assert.equal(next.done, false);
      data += new TextDecoder().decode(next.value);
    }
    const end = data.indexOf('\n\n');
    const event = JSON.parse(data.slice(6, end));
    data = data.slice(end + 2);
    return event;
  }
  const { client } = await receive();
  assert.equal(connected(client), false);
  const connect = (source) =>
    fetch(origin + '/api/chrome/ready', {
      method: 'POST',
      headers: { origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify({ client }),
    });
  assert.equal((await connect('https://example.org')).status, 409);
  assert.equal((await connect(origin)).status, 204);
  assert.equal(connected(client), true);
  const phases = [];
  const run = (opts = {}, guard = (phase) => phases.push(phase)) =>
    inChrome(
      {
        url,
        profile: { name: 'Camille Test', email: 'camille@example.org' },
        letter: 'Example',
        auto: true,
        chrome: { client, target },
        ...opts,
      },
      uuid,
      Buffer.from('CV'),
      Buffer.from('Lettre'),
      guard,
      track(73),
    );
  async function start(opts, guard) {
    const done = run(opts, guard);
    const event = await receive();
    assert.equal(event.kind, 'run');
    assert.equal(event.target, target);
    assert.deepEqual(Object.keys(event).sort(), ['auto', 'kind', 'target', 'ticket']);
    const send = async (seq, op, source = origin) =>
      fetch(origin + '/api/chrome/step', {
        method: 'POST',
        headers: { Origin: source, 'Content-Type': 'application/json' },
        body: JSON.stringify({ seq: seq + 1, ticket: event.ticket, url: target, client, ...op }),
      });
    assert.equal((await send(0, { action: 'start' })).status, 200);
    async function fill() {
      for (const [i, field] of ['name', 'email', 'cv', 'letter'].entries()) {
        const r = await send(i + 1, { action: field === 'cv' ? 'upload' : 'fill', field });
        assert.equal(r.status, 200);
        assert.ok((await r.json()).value);
      }
    }
    return { send, fill, done };
  }
  return { start, run, phases, client, reader };
}

test('Le proxy Vite conserve l’origine de Chrome du premier contact à la fin du lot', async (t) => {
  const { start, reader } = await bridge(t, true);
  const { send, fill, done } = await start({ auto: false });
  await fill();
  assert.equal((await send(5, { action: 'finish', reason: 'review' })).status, 200);
  assert.equal((await done).state, 'prérempli');
  await reader.cancel();
});

test(
  'Chrome lie chaque action à la publication, l’onglet local et la séquence autorisés',
  { timeout: 8000 },
  async (t) => {
    const { start, run, phases, client } = await bridge(t);
    assert.equal((await run({ chrome: { client, target: url } })).reason, 'smart_destination');
    assert.equal((await run({ chrome: { client: crypto.randomUUID(), target } })).reason, 'chrome_lost');
    const { send, fill, done } = await start({ auto: false });
    const name = { action: 'fill', field: 'name' };
    for (const op of [{ client: crypto.randomUUID() }, { ticket: crypto.randomUUID() }, { url }]) {
      assert.equal((await send(1, { ...name, ...op })).status, 409);
    }
    assert.equal((await send(1, name, 'http://localhost:5173')).status, 409);
    assert.equal((await send(2, name)).status, 409);
    assert.deepEqual(phases, ['open', 'open']);
    await fill();
    assert.equal((await send(4, name)).status, 409);
    assert.equal((await send(5, { action: 'submit' })).status, 409);
    assert.equal((await done).state, 'intervention');
    assert.equal(phases.includes('submit'), false);
  },
);
test('Chrome arrête la saisie si le CV ou les autorisations changent', { timeout: 8000 }, async (t) => {
  const { start } = await bridge(t);
  const first = await start({}, (phase) => {
    if (phase === 'upload') throw Error('cv_changed');
  });
  const failed = assert.rejects(first.done, /cv_changed/);
  assert.equal((await first.send(1, { action: 'upload', field: 'cv' })).status, 409);
  await failed;
  const { send, done } = await start();
  process.env.AUTHORIZED_APPLICATION_URLS = url;
  assert.equal((await send(1, { action: 'fill', field: 'email' })).status, 409);
  assert.equal((await done).state, 'erreur avant transmission');
});
test(
  'Chrome exige les pièces avant envoi et les deux preuves après le clic',
  { timeout: 8000 },
  async (t) => {
    const { start, phases, reader } = await bridge(t);
    const first = await start();
    assert.equal((await first.send(1, { action: 'submit' })).status, 409);
    assert.equal((await first.done).state, 'erreur avant transmission');
    for (const proof of [{ post: true }, { receipt: true }, null]) {
      const { send, fill, done } = await start();
      await fill();
      assert.equal((await send(5, { action: 'submit' })).status, 200);
      assert.equal((await send(5, { action: 'submit' })).status, 409);
      if (proof)
        assert.equal((await send(6, { action: 'finish', reason: 'confirmed', ...proof })).status, 200);
      else await reader.cancel();
      assert.equal((await done).state, 'incertain');
    }
    assert.equal(phases.filter((p) => p === 'submit').length, 3);
  },
);
