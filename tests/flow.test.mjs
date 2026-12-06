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
  assert.equal((await queue())[0].state, 'simulé');
  await post('/api/queue', { ...job, start: Date.now() + 60000 });
  await post('/api/stop', {});
  assert.equal((await queue())[0].state, 'annulé');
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
