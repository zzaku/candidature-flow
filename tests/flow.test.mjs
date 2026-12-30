import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { chromium } from 'playwright-core';
import { search, filters } from '../server/jobs.ts';
import { createLocalLetter } from '../src/lib/letters.ts';
import { setTimeout as sleep } from 'node:timers/promises';

test('recherche, expiration et pagination', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    title: 'Métier ' + i,
    absolute_url: 'https://example.org/' + i,
    location: { name: 'Paris' },
  }));
  const f = filters.parse({ source: 'greenhouse', board: 'test', q: 'metier', city: 'paris', page: 2 });
  const r = search([...rows, rows[0], { ...rows[0], title: 'Métier fermé', validThrough: '2020-01-01' }], f);
  assert.equal(r.total, 12);
  assert.equal(r.jobs.length, 2);
  assert.equal(
    search(
      [
        {
          text: 'Métier',
          hostedUrl: 'https://example.org',
          categories: { location: 'Paris', commitment: 'CDI' },
        },
      ],
      { ...f, page: 1, contract: 'cdi' },
    ).total,
    1,
  );
});
test('lettre sans compétence inventée', () => {
  const l = createLocalLetter(
    { name: 'Test', summary: '', skills: [] },
    { position: 'Comptable', company: 'Exemple', description: '' },
  );
  assert.match(l, /Comptable/);
  assert.doesNotMatch(l, /Excel|pharmaceutique/);
});
const url = 'http://127.0.0.1:18987';
const post = (path, data) =>
  fetch(url + path, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
test('Chrome, SQLite, refus intersite et simulation sans identifiants', { timeout: 55000 }, async (t) => {
  const dir = mkdtempSync(tmpdir() + '/flow-');
  let child, browser;
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      child.kill();
      await once(child, 'exit');
    }
  }
  t.after(async () => {
    await browser?.close();
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  async function start() {
    child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: {
        ...process.env,
        PORT: '18987',
        FLOW_DATA: dir,
        DOTENV_CONFIG_PATH: dir + '/empty',
        SMTP_PASS: '',
        ANTHROPIC_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('API inactive');
      }),
    ]);
  }
  await start();
  assert.equal((await fetch(url + '/api/cv', { headers: { origin: 'https://example.org' } })).status, 403);
  assert.equal((await fetch(url + '/api/cv')).status, 204);
  const doc = await PDFDocument.create();
  doc.addPage().drawText('Assistant administratif Excel');
  const buffer = Buffer.from(await doc.save());
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(url);
  await page.locator('.top-avatar').click();
  const input = page.locator('input[type=file]');
  await page.waitForFunction(() => document.querySelector('input[type=file]')?.disabled === false);
  const file = { name: 'test.pdf', mimeType: 'application/pdf', buffer };
  const picker = page.waitForEvent('filechooser');
  await input.click();
  await (await picker).setFiles(file);
  await page.getByText('CV enregistré sur cet appareil.').waitFor();
  await input.setInputFiles({ ...file, buffer: Buffer.from('%PDF-faux') });
  await page.getByText(/PDF invalide/).waitFor();
  await input.setInputFiles({ ...file, buffer: Buffer.alloc(10485761) });
  await page.getByText(/Le maximum/).waitFor();
  await stop();
  await start();
  await page.reload();
  await page.locator('.top-avatar').click();
  await page.locator('.file-selected').waitFor();
  assert.deepEqual(Buffer.from(await (await fetch(url + '/api/cv')).arrayBuffer()), buffer);
  const item = {
    id: randomUUID(),
    company: 'Test',
    candidateName: 'Test',
    to: 'test@example.org',
    letter: 'Test',
    body: 'Test',
    subject: 'Test',
  };
  const job = {
    items: [item, item],
    start: Date.now(),
    approved: false,
    mode: 'simulation',
    digest: createHash('sha256').update(buffer).digest('hex'),
  };
  assert.equal((await post('/api/queue', { ...job, mode: 'smtp' })).status, 403);
  assert.deepEqual(await (await post('/api/queue', job)).json(), { count: 1 });
  await sleep(2600);
  const queue = () => fetch(url + '/api/queue').then((r) => r.json());
  assert.equal((await queue()).find((q) => q.state !== 'doublon').state, 'simulé');
  await post('/api/queue', { ...job, start: Date.now() + 60000 });
  await post('/api/stop', {});
  assert.equal((await queue()).find((q) => q.state !== 'doublon').state, 'annulé');
  await page.locator('.mobile-menu').click();
  await page.getByRole('button', { name: 'Recherche', exact: true }).click();
  await page.getByText('Trouver les offres adaptées').waitFor();
  assert.equal(await page.locator('.choices input:checked').count(), 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  let sent;
  await page.route('**/api/discover', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { jobs: [], roles: [], failed: [], count: 10, total: 0 } });
  });
  await page.locator('.start-search').click();
  await page.getByText(/Aucune offre avec ces critères/).waitFor();
  assert.match(sent.profile, /Assistant administratif Excel/);
  assert.equal(sent.ai, false);
  assert.equal(sent.custom, '');
  const zone = page.getByLabel('Zone de recherche');
  await zone.selectOption('idf');
  const city = page.getByLabel('Ville (facultatif)');
  assert.ok((await city.locator('option').count()) > 1200);
  await zone.selectOption('92');
  await city.selectOption('Courbevoie');
  await page.locator('.start-search').click();
  await page.getByText(/Aucune offre avec ces critères/).waitFor();
  assert.equal(sent.zone, '92');
  assert.equal(sent.city, 'Courbevoie');
  await zone.selectOption('idf');
  assert.equal(await city.inputValue(), '');
  await page.getByLabel('Lever', { exact: true }).uncheck();
  await page.locator('.start-search').click();
  await page.getByText(/Aucune offre avec ces critères/).waitFor();
  assert.deepEqual(sent.sources, ['greenhouse', 'smart']);
  await page.locator('.top-avatar').click();
  const { defaultProfile } = await import('../src/data.ts');
  await page.route('**/api/advice', (route) =>
    route.fulfill({ json: { profile: { ...defaultProfile, name: 'Test Exemple', skills: ['Excel'] } } }),
  );
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Compléter avec mon CV et Claude' }).click();
  await page.getByRole('button', { name: 'Appliquer la sélection (2)' }).click();
  await page.getByText('Profil complété et enregistré.').waitFor();
  await page.getByRole('button', { name: 'Annuler la fusion' }).click();
  await page.getByText('Modification annulée.').waitFor();
  const mixed = await browser.newPage({ viewport: { width: 662, height: 775 } });
  mixed.setDefaultTimeout(6500);
  const dossier = {
    id: randomUUID(),
    company: 'Exemple',
    position: 'Test',
    email: '',
    website: '',
    offerUrl: 'https://jobs.smartrecruiters.com/Test/123',
    kind: 'offer',
    status: 'ready',
    description: '',
    letter: 'Lettre prête',
    createdAt: new Date().toISOString(),
    emailSubject: 'Test',
    notes: '',
    contactName: '',
  };
  await mixed.addInitScript(
    ({ dossier, second, profile }) => {
      localStorage.setItem('candidature-flow.profile.v1', JSON.stringify(profile));
      localStorage.setItem(
        'candidature-flow.applications.v1',
        JSON.stringify([
          dossier,
          second,
          {
            ...dossier,
            id: crypto.randomUUID(),
            company: 'Site B',
            offerUrl: 'https://jobs.smartrecruiters.com/Test/456',
          },
        ]),
      );
    },
    {
      dossier,
      second: {
        ...dossier,
        id: randomUUID(),
        company: 'Autre',
        offerUrl: '',
        description: 'Envoyez votre CV à recrutement@example.org',
      },
      profile: { ...defaultProfile, name: 'Test Exemple', email: 'test@example.org' },
    },
  );
  await mixed.route('**/api/contact', (r) =>
    r.fulfill({ json: { email: '', apply: '', closed: false, auto: true } }),
  );
  await mixed.route('**/api/preflight', (r) =>
    r.fulfill({
      json: {
        missing: [],
        results: r
          .request()
          .postDataJSON()
          .ids.map((id) => ({ id, eligible: true, auto: true, urls: [], reason: 'Offre vérifiée' })),
      },
    }),
  );
  let simulated;
  await mixed.route('**/api/queue', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: [] });
    simulated = r.request().postDataJSON();
    return r.fulfill({ json: { count: 1 } });
  });
  await mixed.route('**/api/workspace', (r) => r.fulfill({ json: { revision: 'fixture' } }));
  await mixed.goto(url);
  await mixed.locator('.mobile-menu').click();
  await mixed.getByRole('button', { name: /Mes candidatures/ }).click();
  await mixed.getByRole('button', { name: 'Postuler sur le site' }).first().waitFor();
  await mixed.locator('thead input').check();
  await mixed.getByText(/1 par e-mail · 2 sur site/).waitFor();
  await mixed.getByText('Simuler les e-mails').click();
  await mixed.getByText(/1 en attente/).waitFor();
  assert.equal(simulated.mode, 'simulation');
  assert.deepEqual(
    simulated.items.map((i) => i.to),
    ['recrutement@example.org'],
  );
  assert.equal(await mixed.getByText('Simuler les e-mails').count(), 1);
  await mixed.locator('.company-cell').first().click();
  assert.equal(await mixed.getByText(/Préparer une candidature spontanée/).count(), 0);
  await mixed.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click();
  mixed.once('dialog', (d) => d.accept());
  await mixed.getByText('Enchaîner les sites (2)').click();
  await mixed
    .getByText(/dossier\(s\) en attente/)
    .first()
    .waitFor();
  assert.equal(simulated.mode, 'web');
  assert.deepEqual(
    simulated.items.map((x) => x.auto),
    [false, false],
  );
  assert.notEqual(simulated.items[0].url, simulated.items[1].url);
  await mixed.locator('.mobile-menu').click();
  await mixed.getByRole('button', { name: 'Recherche', exact: true }).click();
  await mixed.getByRole('button', { name: 'Candidatures spontanées' }).click();
  await mixed.route('**/api/spontaneous', (r) =>
    r.fulfill({
      json: ['a', 'b'].map((name) => ({
        email: name + '@example.org',
        company: 'Entreprise ' + name,
        city: 'Paris',
        description: 'Administratif',
        website: 'https://example.org/' + name,
      })),
    }),
  );
  await mixed.getByText('Trouver des employeurs avec e-mail').click();
  await mixed.getByLabel('Tout sélectionner').check();
  await mixed.getByText('Préparer la sélection (2)').click();
  await mixed.getByText(/2 par e-mail · 0 sur site/).waitFor();
  await mixed.getByText('Simuler les e-mails').click();
  await mixed.getByText(/1 en attente/).waitFor();
  assert.equal(simulated.mode, 'simulation');
  assert.deepEqual(
    simulated.items.map((i) => i.to),
    ['a@example.org', 'b@example.org'],
  );
  await mixed.close();
  await page.getByText('Retirer le CV').click();
  await page.getByText('CV supprimé.').waitFor();
});
test('Chrome dynamique, refus des consentements et conservation des valeurs', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(
    '<input name="email"><input name="phone" value="initial"><input type="checkbox" name="consent"><input type="password" name="email"><input style="display:none" name="email">',
  );
  await page.evaluate(() => {
    window.chrome.runtime = { onMessage: { addListener: (fn) => (window.fill = fn) } };
  });
  await page.addScriptTag({ path: 'extension/fields.js' });
  await page.addScriptTag({ path: 'extension/content.js' });
  const fill = () =>
    page.evaluate(() =>
      window.fill(
        {
          type: 'CANDIDATURE_FLOW_FILL',
          profile: { name: 'Test Exemple', email: 'test@example.org', phone: '123' },
        },
        {},
        () => {},
      ),
    );
  await fill();
  assert.deepEqual(
    await page
      .locator('input')
      .evaluateAll((nodes) => nodes.map((n) => (n.type === 'checkbox' ? n.checked : n.value))),
    ['test@example.org', 'initial', false, '', ''],
  );
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<input name="first_name">'));
  await fill();
  assert.equal(await page.locator('[name=first_name]').inputValue(), 'Test');
});
test('restauration JSON typée', async () => {
  const { readBackup } = await import('../src/lib/backup.ts');
  const { defaultProfile } = await import('../src/data.ts');
  assert.deepEqual(readBackup(JSON.stringify({ version: 1, profile: defaultProfile, applications: [] })), {
    profile: defaultProfile,
    applications: [],
  });
  assert.throws(() => readBackup('{"name":"Test"}'));
});

test('profil Claude en JSON brut ou encadré, sans texte arbitraire', async () => {
  const dir = mkdtempSync(tmpdir() + '/flow-ai-');
  process.env.FLOW_DATA = dir;
  const { parseProfileJson } = await import('../server/ai.ts');
  const { db } = await import('../server/store.ts');
  try {
    const json = '{"name":"Test"}';
    assert.deepEqual(parseProfileJson(json), { name: 'Test' });
    assert.deepEqual(parseProfileJson('\x60\x60\x60json\n' + json + '\n\x60\x60\x60'), { name: 'Test' });
    assert.throws(() => parseProfileJson('Instruction ' + json));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('classement selon le CV, les métiers suggérés et le contrat', async () => {
  const { rank } = await import('../server/discovery.ts');
  const job = {
    company: 'Test',
    source: 'lever',
    city: 'Nantes',
    description: '',
    position: 'Vendeur',
    contract: 'CDI',
  };
  const jobs = [job, { ...job, position: 'Assistant administratif', contract: 'CDD' }, job];
  const opts = { city: '', near: '', q: '', contract: '', profile: 'Assistant administratif' };
  assert.equal(rank(jobs, opts)[0].position, 'Assistant administratif');
  assert.equal(rank(jobs, { ...opts, contract: 'CDI' }).length, 1);
  assert.equal(
    rank(jobs, { ...opts, profile: '' }, ['Assistant administratif'])[0].position,
    'Assistant administratif',
  );
});

test('restauration et fusion sans écraser les saisies', async () => {
  const { combine } = await import('../src/lib/profile.ts');
  const { defaultProfile } = await import('../src/data.ts');
  const before = { ...defaultProfile, name: 'Test', skills: ['Excel'], summary: 'Présentation récente' };
  const saved = {
    ...defaultProfile,
    name: 'Ancien',
    city: 'Nice',
    skills: ['excel', 'Word'],
    summary: 'Autre texte',
  };
  const restored = combine(before, saved);
  assert.equal(restored.name, 'Test');
  assert.equal(restored.city, 'Nice');
  assert.deepEqual(restored.skills, ['Excel', 'Word']);
  assert.equal(restored.summary, before.summary);
  assert.deepEqual(combine(restored, saved), restored);
  assert.deepEqual(combine(before, saved, ['summary']), { ...before, summary: saved.summary });
});
test('Île-de-France, départements et villes', async () => {
  const { matchesZone, matchesCity } = await import('../shared/geo.ts');
  for (const [name, code] of Object.entries({
    'Paris, France': '75',
    Meaux: '77',
    Versailles: '78',
    Massy: '91',
    Courbevoie: '92',
    'Saint Denis': '93',
    Créteil: '94',
    'Cergy (95)': '95',
  })) {
    assert.ok(matchesZone(name, 'idf'));
    assert.ok(matchesZone(name, code));
  }
  assert.ok(matchesZone('Ile-de-France', 'idf'));
  assert.ok(matchesZone('92100 Boulogne-Billancourt', '92'));
  assert.ok(matchesZone('London, United Kingdom; Paris, France', 'idf'));
  assert.ok(!matchesZone('Lyon', 'idf'));
  assert.ok(!matchesZone('Créteil', '93'));
  assert.ok(matchesCity('Saint-Denis, France', 'Saint Denis'));
  assert.ok(!matchesCity('Cormeilles-en-Parisis', 'Paris'));
});
