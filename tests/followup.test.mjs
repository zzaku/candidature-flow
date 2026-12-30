import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestions, readMailbox } from '../server/inbox.ts';
import { defaultProfile } from '../src/data.ts';
import { db, hash, sync } from '../server/store.ts';
import { enqueue, worker } from '../server/queue.ts';
import { capacity, track, errorHistory } from '../server/live.ts';
import { relevantProfile } from '../shared/review.ts';
import { renderResume } from '../server/versions.ts';
import { PDFDocument } from 'pdf-lib';
const profile = {
  ...defaultProfile,
  name: 'Camille Test',
  email: 'camille@example.org',
  skills: ['Vélo', 'Excel'],
};
const job = {
  id: crypto.randomUUID(),
  company: 'Entreprise test',
  position: 'Gestion',
  description: 'Excel',
  email: 'rh@example.org',
  kind: 'spontaneous',
  letter: 'Gestion Entreprise test',
  status: 'sent',
  sentAt: new Date(Date.now() - 60000).toISOString(),
};
const env = { sender: job.email, subject: 'Entretien Gestion', time: Date.now() };
test('rapprochement, date, refus, accusés et ambiguïté', () => {
  const match = (patch, items = [job]) => suggestions([{ ...env, ...patch }], items);
  assert.equal(match({})[0].status, 'interview');
  assert.equal(match({ subject: 'Refus suite à un entretien' })[0].status, 'rejected');
  assert.equal(match({ time: 10 }).length, 0);
  assert.equal(match({ subject: 'Accusé de réception' }).length, 0);
  assert.equal(match({ sender: 'inconnu@example.org' }).length, 0);
  assert.equal(match({}, [job, { ...job, id: '2' }]).length, 0);
  assert.equal(match({ subject: 'Retour de candidature' })[0].status, 'replied');
});
test('Outlook et Gmail, métadonnées uniquement, avec transports fictifs', async (t) => {
  for (const k of ['GMAIL_READ_TOKEN', 'OUTLOOK_READ_TOKEN']) {
    process.env[k] = 'fixture';
    t.after(() => delete process.env[k]);
  }
  const request = async (url, opt) => {
    assert.equal(opt.redirect, 'error');
    assert.equal(opt.headers.Authorization, 'Bearer fixture');
    if (url.includes('graph.microsoft.com')) {
      assert.match(url, /\$select=subject,from,receivedDateTime/);
      return Response.json({
        value: [
          {
            from: { emailAddress: { address: env.sender } },
            subject: env.subject,
            receivedDateTime: new Date(env.time).toISOString(),
          },
        ],
      });
    }
    if (url.includes('maxResults')) return Response.json({ messages: [{ id: 'sample' }] });
    assert.match(url, /format=metadata/);
    return Response.json({
      internalDate: env.time,
      payload: {
        headers: [
          { name: 'From', value: 'Example <' + env.sender + '>' },
          { name: 'Subject', value: env.subject },
        ],
      },
    });
  };
  for (const name of ['outlook', 'gmail']) assert.deepEqual(await readMailbox(name, request), [env]);
});
test('CV ciblé produit uniquement avec les acquis du profil', async () => {
  const p = relevantProfile(profile, job);
  assert.deepEqual(p.skills, ['Excel', 'Vélo']);
  assert.deepEqual(profile.skills, ['Vélo', 'Excel']);
  const output = await PDFDocument.load(await renderResume(profile, job));
  assert.equal(output.getPageCount(), 1);
});
test('pression machine, historique limité, masquage et expiration', (t) => {
  assert.equal(capacity(0.5, 0.2), 3);
  assert.equal(capacity(0.1, 2), 2);
  assert.equal(capacity(0.01, 2), 1);
  t.mock.timers.enable({ apis: ['Date'], now: 1800000000000 });
  for (let i = 0; i < 24; i++) {
    const run = track(i + 1);
    run.action('fill', 'private-field')();
    run.finish('intervention', 'captcha');
  }
  assert.equal(errorHistory().length, 20);
  assert.ok(errorHistory().every((r) => r.id < 0));
  assert.ok(!JSON.stringify(errorHistory()).includes('private-field'));
  t.mock.timers.tick(86400001);
  assert.equal(errorHistory().length, 0);
});
test('relance unique, confirmation initiale exigée, réponse avant échéance bloque l’envoi', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1800000000000 });
  const pdf = Buffer.from('fixture');
  db.prepare('insert into cv values(1,?)').run(pdf);
  const { sentAt, ...before } = job;
  const a = { ...before, status: 'ready' };
  const revision = sync({ profile, applications: [a] });
  const message = { ...a, candidateName: profile.name, to: a.email, body: 'Message fictif', validated: true };
  const batch = {
    mode: 'smtp',
    profile,
    approved: true,
    start: Date.now(),
    digest: hash(pdf),
    revision,
    items: [message],
  };
  assert.equal(enqueue(batch).count, 1);
  const id = db.prepare('select id from tasks').get().id;
  const follow = {
    ...batch,
    start: Date.now() + 10000,
    items: [{ ...message, followup: id, body: 'Relance fictive' }],
  };
  assert.equal(enqueue(follow).count, 0);
  let count = 0;
  const run = worker(async (_m, _cv, _sim, guard) => {
    guard('smtp');
    count++;
  });
  await run();
  follow.revision = sync({ profile, applications: [job] }, revision);
  assert.equal(enqueue({ ...follow, items: [{ ...follow.items[0], to: 'other@example.org' }] }).count, 0);
  assert.equal(enqueue(follow).count, 1);
  assert.deepEqual(enqueue(follow).excluded, ['duplicate']);
  await run();
  assert.equal(count, 1);
  sync({ profile, applications: [{ ...job, status: 'interview' }] }, follow.revision);
  t.mock.timers.tick(10001);
  await run();
  assert.equal(count, 1);
  assert.equal(
    db.prepare("select reason from tasks where state='intervention'").get().reason,
    'approval_changed',
  );
});
