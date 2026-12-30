import test from 'node:test';
import assert from 'node:assert/strict';
import { identity, boardLinks } from '../shared/identity.ts';
import { localFile } from '../server/public.ts';
import { franceTravail, transit } from '../server/providers.ts';
import { discover, preferences } from '../server/discovery.ts';
import { db, sync } from '../server/store.ts';
import { reconcile } from '../src/lib/reconcile.ts';
import { spontaneous } from '../server/spontaneous.ts';
const opts = preferences.parse({
  q: 'Gestion',
  zone: 'idf',
  sources: ['local'],
  city: '',
  contract: '',
  profile: 'Gestion Excel',
  near: 'Paris',
  page: 1,
  ai: false,
});
test('France Travail, pagination bornée, OAuth et lieux IDFM sans appel extérieur', async (t) => {
  assert.equal((await franceTravail(opts)).status.state, 'indisponible');
  for (const k of ['IDFM_API_KEY', 'FRANCE_TRAVAIL_CLIENT_ID', 'FRANCE_TRAVAIL_CLIENT_SECRET']) {
    process.env[k] = 'fixture';
    t.after(() => delete process.env[k]);
  }
  const api = async (url, params) => {
    assert.equal(params.redirect, 'error');
    const u = new URL(url);
    if (u.hostname === 'entreprise.francetravail.fr') return Response.json({ access_token: 'fixture' });
    assert.equal(u.searchParams.get('region'), '11');
    assert.equal(u.searchParams.get('motsCles'), 'Gestion');
    assert.equal(params.headers.Authorization, 'Bearer fixture');
    const n = Number(u.searchParams.get('range').split('-')[0]);
    return Response.json(
      { resultats: [{ id: String(n + 1), intitule: 'Gestion', lieuTravail: { libelle: 'Paris' } }] },
      { headers: { 'content-range': 'offres ' + n + '-' + n + '/2' } },
    );
  };
  const r = await franceTravail(opts, api);
  assert.equal(r.rows.length, 2);
  assert.equal(r.status.state, 'complet');
  assert.ok(r.rows.every((a) => a.manual));
  const route = await transit('Paris', 'Test', async (url, opts) => {
    assert.equal(opts.headers.apikey, 'fixture');
    if (url.includes('places?'))
      return Response.json({
        places: [{ embedded_type: 'stop_area', stop_area: { coord: { lat: '48', lon: '2' } } }],
      });
    return Response.json({
      journeys: [{ sections: [{ type: 'public_transport' }], duration: 301, nb_transfers: 0 }],
    });
  });
  assert.equal(route.minutes, 6);
});
test('offres déjà ajoutées puis supprimées, y compris sur un ancien instantané', async () => {
  const url = 'https://fr.indeed.com/viewjob?jk=exemple&utm_source=demo';
  const other = 'https://www.indeed.com/jobs?vjk=exemple';
  assert.equal(identity(url), identity(other));
  assert.notEqual(identity(url), identity(url.replace('exemple', 'other')));
  const a = {
    company: 'Test',
    position: 'Gestion',
    offerUrl: url,
    id: crypto.randomUUID(),
    source: 'local',
    description: 'Excel',
    city: 'Paris',
    contract: 'CDI',
    board: 'local',
    reference: 'a',
  };
  db.prepare("insert into listings values('local:local','a',?,?,'local')").run(JSON.stringify(a), Date.now());
  const first = await discover(opts);
  assert.equal(first.jobs.length, 1);
  assert.deepEqual(first.known, []);
  assert.ok(first.jobs[0].compatibility > 0 && first.jobs[0].compatibility <= 100);
  const copy = { ...a, id: crypto.randomUUID(), offerUrl: other };
  const b = { ...copy, id: crypto.randomUUID(), offerUrl: 'https://example.org/fake' };
  assert.deepEqual(reconcile([a], [copy, b]), [a, b]);
  const rev = sync({ profile: {}, applications: [copy] });
  sync({ profile: {}, applications: [] }, rev);
  for (const snapshot of [first.snapshot, undefined])
    assert.deepEqual((await discover({ ...opts, snapshot })).known, [identity(url)]);
});
test('raccourcis et alertes de portails filtrées et dédupliquées', async () => {
  const l = boardLinks('Gestion & opérations', 'Île-de-France');
  assert.equal(new URL(l.Indeed).searchParams.get('q'), 'Gestion & opérations');
  assert.ok(l['Welcome to the Jungle']);
  const links = [
    'https://fr.indeed.com/viewjob?jk=demo',
    'https://fr.indeed.com/viewjob?jk=demo&utm_source=duplicate',
    'https://fr.indeed.com/unsubscribe',
    'https://www.welcometothejungle.com/fr/companies/demo/jobs/test',
    'https://www.welcometothejungle.com/fr/privacy',
  ];
  const rows = await localFile('eml', Buffer.from('Subject: Gestion\r\n\r\n' + links.join('\n')));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.manual));
  assert.ok(spontaneous({ ...opts, q: '' }).some((x) => x.city === 'Louveciennes'));
});
