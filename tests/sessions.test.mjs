import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db, hash, sync } from '../server/store.ts';
import { enqueue, control, worker, quota } from '../server/queue.ts';
const profile = { name: 'Camille Test', email: 'candidate@example.org' };
const pdf = Buffer.from('fixture');
const make = (company) => ({
  id: randomUUID(),
  company,
  candidateName: profile.name,
  to: 'rh@example.org',
  subject: 'Candidature',
  kind: 'spontaneous',
  body: 'Test',
  letter: 'Lettre de Camille Test pour ' + company,
  validated: true,
});
function launch(items) {
  const revision = sync(
    { profile, applications: items.map((x) => ({ ...x, email: x.to, status: 'ready' })) },
    db.prepare('select revision from workspace').get()?.revision,
  );
  return enqueue({
    mode: 'smtp',
    items,
    profile,
    revision,
    approved: true,
    start: Date.now(),
    digest: hash(pdf),
  });
}
test('plafond glissant, réservation concurrente, arrêt pendant DNS, CV remplacé', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1800000000000 });
  db.prepare('insert into cv values(1,?)').run(pdf);
  const sent = [];
  const work = worker(async (m, cv, sim, guard) => {
    guard('smtp');
    sent.push(m.id);
  });
  const entries = Array.from({ length: 6 }, (_, i) => make('Demo ' + i));
  assert.equal(launch(entries).count, 6);
  assert.equal(launch(entries).count, 0);
  await Promise.all([work(), work()]);
  for (let i = 0; i < 6; i++) await work();
  assert.equal(new Set(sent).size, 5);
  assert.equal(sent.length, 5);
  assert.equal(quota().remaining, 0);
  assert.equal(db.prepare("select due from tasks where state='attente'").get().due, Date.now() + 86400000);
  t.mock.timers.tick(86400000);
  await work();
  assert.equal(sent.length, 6);
  const { id } = launch([make('DNS')]);
  await worker(async (m, cv, sim, guard) => {
    guard('smtp');
    control(id, 'stop');
    throw Object.assign(Error(), { code: 'EDNS' });
  })();
  assert.equal(db.prepare('select state from tasks where campaign=?').get(id).state, 'annulé');
  launch([make('CV')]);
  db.exec('delete from cv');
  await work();
  assert.equal(sent.length, 6);
  assert.equal(db.prepare('select reason from tasks order by id desc').get().reason, 'cv_changed');
});
test('20 dossiers mixtes, 2 workers, pause et reprise, verrou intercanal et coupure', async () => {
  db.prepare('insert or replace into cv values(1,?)').run(pdf);
  const items = Array.from({ length: 20 }, (_, i) => ({
    ...make('Fixture ' + i),
    kind: 'offer',
    url: 'https://jobs.smartrecruiters.com/Demo/' + (1000 + i),
    channel: i % 2 ? 'web' : 'smtp',
  }));
  const data = {
    profile,
    applications: items.map((x) => ({ ...x, offerUrl: x.url, email: x.to, status: 'ready' })),
  };
  const revision = sync(data, db.prepare('select revision from workspace').get().revision);
  const batch = {
    items,
    revision,
    profile,
    digest: hash(pdf),
    mode: 'mixed',
    approved: true,
    start: Date.now(),
  };
  const { id, count } = enqueue(batch);
  assert.equal(count, 20);
  const done = new Set();
  const work = worker(async (m, cv, sim, guard, web) => {
    guard(web ? 'submit' : 'smtp');
    assert.ok(!done.has(m.id));
    done.add(m.id);
    if (done.size === 2) throw Error();
    return { state: web ? 'confirmé web' : 'accepté SMTP', reason: '' };
  });
  control(id, 'pause');
  await work();
  assert.equal(done.size, 0);
  control(id, 'resume');
  for (let i = 0; i < 15; i++) await Promise.all([work(), work()]);
  assert.equal(
    db.prepare("select count(*) n from tasks where campaign=? and state='incertain'").get(id).n,
    1,
  );
  assert.equal(enqueue({ ...batch, items: items.map((i) => ({ ...i, channel: 'web' })) }).count, 0);
  assert.equal(
    db.prepare("select count(*) n from tasks where campaign=? and state='attente'").get(id).n + done.size,
    20,
  );
  control(id, 'stop');
});
