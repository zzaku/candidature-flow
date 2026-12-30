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

test('1 à 3 traitements web avec pause, capacité Chrome, simulation indépendante et CV remplacé', async () => {
  const { holdWindow } = await import('../server/live.ts');
  db.prepare('insert or replace into cv values(1,?)').run(pdf);
  const items = Array.from({ length: 8 }, (_, i) => ({
    ...make('Dossier ' + i),
    kind: 'offer',
    url: 'https://jobs.smartrecruiters.com/Demo/' + (8000 + i),
  }));
  const revision = sync(
    { profile, applications: items.map((x) => ({ ...x, offerUrl: x.url, status: 'ready' })) },
    db.prepare('select revision from workspace').get().revision,
  );
  const batch = {
    items,
    revision,
    profile,
    digest: hash(pdf),
    mode: 'web',
    approved: true,
    start: Date.now(),
  };
  for (const parallelism of [0, 1.5, 4]) assert.throws(() => enqueue({ ...batch, parallelism }));
  const single = enqueue({ ...batch, items: items.slice(0, 2) });
  const start = [],
    done = [];
  let gate = Promise.withResolvers();
  const work = worker(async (m, cv, sim, guard, web, live) => {
    assert.ok(cv.equals(pdf));
    if (sim) {
      assert.equal(live, undefined);
      return;
    }
    assert.ok(web);
    start.push([m.id, live.slot]);
    await gate.promise;
    guard('fill');
    done.push(m.id);
    return { state: 'prérempli', reason: 'review' };
  });
  const first = work();
  assert.equal(work(), undefined);
  assert.equal(start.length, 1);
  control(single.id, 'pause');
  gate.resolve();
  await first;
  assert.equal(done.length, 0);
  assert.equal(work(), undefined);
  control(single.id, 'stop');
  gate = Promise.withResolvers();
  const parallel = enqueue({ ...batch, items: items.slice(2), parallelism: 3 });
  const release = [11, 12, 13, 14].map(holdWindow);
  assert.equal(work(), undefined);
  assert.equal(db.prepare('select sum(attempts) n from tasks where campaign=?').get(parallel.id).n, 0);
  release[0]();
  const second = work();
  assert.equal(work(), undefined);
  release[1]();
  release[2]();
  release[3]();
  const running = [second, work(), work()];
  assert.equal(work(), undefined);
  assert.deepEqual(
    start.slice(-3).map(([, slot]) => slot),
    [0, 1, 2],
  );
  enqueue({ ...batch, mode: 'simulation', items: [make('Simulation')] });
  await work();
  assert.equal(
    db.prepare("select state from tasks where mode='simulation' order by id desc").get().state,
    'simulé',
  );
  gate.resolve();
  await Promise.all(running);
  assert.equal(new Set(done).size, 3);
  gate = Promise.withResolvers();
  const remaining = [work(), work(), work()];
  assert.equal(start.length, 7);
  db.prepare('update cv set pdf=?').run(Buffer.from('modified'));
  gate.resolve();
  await Promise.all(remaining);
  assert.equal(done.length, 3);
  assert.equal(
    db.prepare("select count(*) n from tasks where campaign=? and reason='cv_changed'").get(parallel.id).n,
    3,
  );
  assert.equal(db.prepare('select max(attempts) n from tasks where campaign=?').get(parallel.id).n, 1);
});
