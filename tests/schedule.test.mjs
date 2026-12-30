import test from 'node:test';
import assert from 'node:assert/strict';
import { db, hash, sync } from '../server/store.ts';
import { saveRule, scheduled, prepare, nextTime, prepareOne } from '../server/schedule.ts';
import { defaultProfile } from '../src/data.ts';
test('heure de Paris, veille, simulation sans autorisation et reprise de lettre', async (t) => {
  const start = Date.parse('2026-03-28T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  assert.equal(nextTime('09:00', 'daily', start), Date.parse('2026-03-29T07:00:00Z'));
  const profile = { ...defaultProfile, name: 'Camille Test', email: 'camille@example.org' };
  const pdf = Buffer.from('fixture');
  db.prepare('insert into cv values(1,?)').run(pdf);
  const options = {
    sources: ['smart'],
    custom: 'Example',
    page: 1,
    profile: '',
    q: '',
    near: '',
    ai: false,
    contract: '',
    city: '',
  };
  const form = {
    profile,
    options,
    name: 'Recherche',
    time: '09:00',
    frequency: 'daily',
    limit: 4,
    threshold: 0,
    digest: hash(pdf),
  };
  sync({ profile, applications: [] });
  assert.throws(() => saveRule({ ...form, mode: 'submit' }));
  saveRule(form);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({
      content: [{ id: '100', name: 'Administratif', location: { city: 'Paris' } }],
      totalFound: 1,
    });
  });
  t.mock.timers.tick(5 * 86400000);
  await scheduled();
  await scheduled();
  assert.equal(calls, 1);
  assert.equal(db.prepare('select mode from tasks').get()?.mode, 'simulation');
  const a = {
    id: crypto.randomUUID(),
    company: 'Entreprise',
    position: 'Poste',
    status: 'draft',
    letter: '',
    description: '',
  };
  prepare(profile, [a, { ...a, id: crypto.randomUUID(), letter: 'Texte corrigé' }], true);
  await prepareOne();
  const row = db.prepare('select * from drafts where application=?').get(a.id);
  assert.equal(row.state, 'prêt');
  assert.match(row.source, /indisponible/);
  assert.equal(db.prepare('select count(*) n from drafts where source=?').get('manuel').n, 1);
  assert.equal(calls, 1);
});
test('préparation interrompue, reprise du bail et correction conservée', async () => {
  const profile = { ...defaultProfile, name: 'Camille Test' };
  const a = {
    id: crypto.randomUUID(),
    company: 'Entreprise',
    position: 'Gestion',
    status: 'draft',
    letter: '',
    description: '',
  };
  const batch = prepare(profile, [a], false);
  db.prepare("update drafts set state='préparation',lease=0,owner='ancien' where batch=?").run(batch);
  await prepareOne();
  assert.equal(db.prepare('select state from drafts where batch=?').get(batch).state, 'prêt');
  assert.equal(db.prepare("select count(*) n from drafts where source='manuel'").get().n, 1);
});
test('spontanées programmées en simulation, exclusions appliquées et aucun appel distant', async (t) => {
  const profile = { ...defaultProfile, name: 'Camille Test', email: 'camille@example.org' };
  const options = {
    sources: ['smart'],
    page: 1,
    profile: '',
    q: '',
    near: '',
    ai: false,
    contract: '',
    city: '',
    exclude: 'Gelin,Cnam',
  };
  const id = saveRule({
    direct: true,
    profile,
    options,
    name: 'Spontanées',
    time: '09:00',
    frequency: 'daily',
    limit: 10,
    threshold: 0,
    digest: hash(Buffer.from('fixture')),
  });
  db.exec('update boards set enabled=0');
  db.prepare('update rules set due=0 where id=?').run(id);
  t.mock.method(globalThis, 'fetch', () => assert.fail('network'));
  await scheduled();
  const tasks = db
    .prepare('select t.mode,t.company from tasks t join executions e on e.campaign=t.campaign where e.rule=?')
    .all(id);
  assert.equal(tasks.length, 8);
  assert.ok(tasks.some((t) => t.company === 'Ville de Louveciennes'));
  assert.equal(new Set(tasks.map((t) => t.company)).size, tasks.length);
  assert.ok(tasks.every((t) => t.mode === 'simulation' && !/Gelin|Cnam/.test(t.company)));
});
