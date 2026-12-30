import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../server/jobs.ts';
import { rank, discover, preferences } from '../server/discovery.ts';
const f = preferences.parse({
  sources: ['smart'],
  custom: 'Fixture',
  city: '',
  q: '',
  contract: '',
  profile: '',
  near: '',
  ai: false,
  page: 1,
});
const rows = Array.from({ length: 235 }, (_, i) => ({
  id: String(i + 1),
  name: 'Agent de saisie ' + i,
  location: { city: 'Paris' },
}));
test('deux références au même intitulé et une copie', () => {
  const r = rows[0];
  assert.equal(
    search([r, { ...r, id: '2' }, r], {
      source: 'smart',
      board: 'Demo',
      q: '',
      city: '',
      contract: '',
      page: 1,
    }).total,
    2,
  );
});
test('équivalence métier en recherche élargie', () => {
  const r = search(rows, { source: 'smart', board: 'Demo', q: '', city: '', contract: '', page: 1 }).jobs[0];
  assert.equal(rank([r], { ...f, q: 'opérateur de saisie', expanded: true }).length, 1);
});
test('235 annonces, reprise puis resynchronisation', async (t) => {
  let fail = true;
  const offsets = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    offsets.push(offset);
    if (offset === 100 && fail) {
      fail = false;
      throw Error('offline');
    }
    return Response.json({ totalFound: 235, content: rows.slice(offset, offset + 100) });
  });
  assert.equal((await discover(f)).total, 100);
  assert.equal((await discover(f)).total, 235);
  assert.equal((await discover({ ...f, refresh: true })).total, 235);
  assert.deepEqual(offsets, [0, 100, 100, 200, 0, 100, 200]);
});
test('429, 403, page répétée, HTML, latence, reprise et dégradation par source', async (t) => {
  const { collectBoard } = await import('../server/collect.ts');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (u) => {
    const board = new URL(u).pathname.split('/')[3];
    calls.push(board);
    if (board === 'limited') return new Response('', { status: 429, headers: { 'retry-after': '90' } });
    if (board === 'denied') return new Response('', { status: 403 });
    if (board === 'broken') return new Response('<html>');
    if (board === 'slow') throw new DOMException('timeout', 'TimeoutError');
    return Response.json({ content: rows.slice(0, 100), totalFound: 235 });
  });
  for (const [board, reason] of [
    ['limited', 'HTTP 429'],
    ['limited', 'HTTP 429'],
    ['denied', 'HTTP 403'],
    ['broken', 'réponse invalide'],
    ['slow', 'connexion ou délai'],
    ['loop', 'page répétée'],
  ]) {
    const result = await collectBoard({ source: 'smart', board });
    assert.equal(result.status.error, reason);
  }
  assert.equal(calls.filter((s) => s === 'limited').length, 1);
  assert.equal(calls.filter((s) => s === 'loop').length, 2);
});
test('rayon, contrat OU, variantes, fermeture et inconnues', () => {
  const base = {
    ...rows[0],
    source: 'smart',
    board: 'Demo',
    company: 'Test',
    description: 'Excel',
    city: 'Gonesse',
    position: 'Opératrice de saisie',
    contract: 'Intérim',
    lat: 49,
    lon: 2,
  };
  const list = [
    base,
    { ...base, position: 'Agent de saisie', contract: 'CDD' },
    { ...base, city: '', lat: null, contract: '' },
    { ...base, city: 'Lyon', lat: 45 },
    { ...base, expired: true },
    { ...base, position: 'Logistique' },
  ].map((j, i) => ({ ...j, reference: String(i) }));
  const r = rank(list, {
    ...f,
    contracts: ['CDI', 'CDD', 'Intérim'],
    lat: 49,
    lon: 2,
    radius: 20,
    q: 'opérateur de saisie',
  });
  assert.equal(r.length, 3);
  assert.ok(r.some((j) => j.gaps.includes('Lieu inconnu')));
  assert.ok(r.some((j) => j.km === 0));
});
test('CSV en flux, alertes EML sans pixels et accès non configuré', async (t) => {
  const { localFile, csvRows } = await import('../server/public.ts');
  const { prospects } = await import('../server/employers.ts');
  const { Readable } = await import('node:stream');
  t.mock.method(globalThis, 'fetch', () => assert.fail('network'));
  const mail = await localFile(
    'eml',
    Buffer.from(
      'Subject: Poste\r\nContent-Type: text/html\r\n\r\n<img src="https://pixel.example.org"><a href="https://example.org/job">Postuler</a>',
    ),
  );
  assert.deepEqual(
    mail.map((j) => j.offerUrl),
    ['https://example.org/job'],
  );
  const file = await localFile(
    'csv',
    Buffer.from(
      'entreprise;poste;ville;url;description\nDemo;Saisie;Paris;https://example.org/job;"ligne 1\nligne 2"',
    ),
  );
  assert.equal(file.length, 1);
  for (const [source, header] of [
    ['region', 'ref;Titre du poste'],
    ['bpce', "référence de l'offre;Titre de l'annonce"],
    ['csp', 'Référence;Intitulé du poste'],
  ]) {
    const rows = await Array.fromAsync(csvRows(Readable.from([header + '\nA;D', 'emo']), source));
    assert.equal(rows[0].position, 'Demo');
    assert.equal(rows[0].manual, true);
  }
  assert.equal((await prospects({ rome: 'A0000', commune: '75056' })).companies.length, 0);
});
test('référence publique réutilisée, identifiant régional et lieux multiples', async (t) => {
  const { collectBoard } = await import('../server/collect.ts');
  const csv =
    "référence de l'offre;Titre de l'annonce;Ville;URL candidature\nX;Conseil;Paris;https://example.org/a\nX;Conseil;Lyon;https://example.org/a\nX;Conseil;Paris;https://example.org/b";
  t.mock.method(globalThis, 'fetch', async (u) =>
    u.startsWith('https://www.data.gouv.fr')
      ? Response.json({
          license: 'lov2',
          resources: [
            {
              format: 'csv',
              url: 'https://bpce.opendatasoft.com/test',
              last_modified: new Date().toISOString(),
            },
          ],
        })
      : new Response(csv),
  );
  const result = await collectBoard({ source: 'bpce', board: 'bpce' });
  assert.equal(result.rows.length, 2);
  assert.equal(rank(result.rows, f).length, 2);
  assert.deepEqual(result.rows.find((r) => r.offerUrl.endsWith('/a')).locations.sort(), ['Lyon', 'Paris']);
  const { normalize } = await import('../server/public.ts');
  const rows = ['1', '2'].map((id) => normalize('region', { id, ref: 'X', 'Titre du poste': 'Assistant' }));
  assert.equal(rank(rows, f).length, 2);
});
test('archive de 85 002 entrées en flux, sans troncature', async () => {
  const { csvRows } = await import('../server/public.ts');
  const { Readable } = await import('node:stream');
  async function* chunks() {
    yield 'Référence;Intitulé du poste\n';
    for (let i = 0; i < 85; i++) yield 'A;Exemple\n'.repeat(1000);
    yield 'B;Exemple\nC;Exemple\n';
  }
  let n = 0;
  for await (const row of csvRows(Readable.from(chunks()), 'csp')) n++;
  assert.equal(n, 85002);
});
