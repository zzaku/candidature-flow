import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { PDFDocument } from 'pdf-lib';
import { defaultProfile } from '../src/data.ts';
import { point, clearPointer } from '../server/pointer.ts';

test('le repère Chrome vise le bon champ, ignore les clics et disparaît à la reprise manuelle', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<form><input><input><input type="file" hidden></form>');
  let target;
  const live = {
    slot: 1,
    action: (_action, _field, layout) => {
      target = layout.target;
    },
  };
  const second = page.locator('input').nth(1);
  await point(live, second, 'fill', 'last');
  assert.deepEqual(target, [500, 0, 500, 1000]);
  const marker = page.locator('html>[data-candidatureflow-pointer]');
  assert.equal(await marker.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  await second.click();
  assert.ok(await second.evaluate((el) => document.activeElement === el));
  await point(live, page.locator('[type=file]'), 'upload', 'cv');
  assert.equal(target, undefined);
  assert.equal(await marker.count(), 0);
  await point(live, second, 'fill', 'last');
  await clearPointer(page);
  assert.equal(await marker.count(), 0);
});
test(
  'deux parcours Chrome simultanés, flux local sans valeurs, relecture sans nouvelle action',
  { timeout: 55000 },
  async (t) => {
    const url = 'http://127.0.0.1:19109';
    const child = spawn(
      process.execPath,
      ['--import', './tests/portals.mjs', '--import', 'tsx', 'server/index.ts'],
      { env: { ...process.env, PORT: '19109' }, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    t.after(async () => {
      if (child.exitCode === null && !child.signalCode) {
        child.kill('SIGKILL');
        await once(child, 'exit');
      }
    });
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('serveur');
      }),
    ]);
    assert.equal(
      (await fetch(url + '/api/live', { headers: { origin: 'https://example.org' } })).status,
      403,
    );
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const data = new FormData();
    data.append('cv', new Blob([await pdf.save()], { type: 'application/pdf' }), 'CV.pdf');
    assert.equal(
      (await fetch(url + '/api/cv', { method: 'POST', headers: { origin: url }, body: data })).status,
      204,
    );
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1370, height: 890 } });
    page.setDefaultTimeout(16000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(
      (profile) => {
        localStorage.setItem('candidature-flow.profile.v1', JSON.stringify(profile));
        localStorage.setItem(
          'candidature-flow.applications.v1',
          JSON.stringify(
            ['988', '989'].map((id) => ({
              id: crypto.randomUUID(),
              company: 'Fixture ' + id,
              position: 'Conseil',
              letter: 'Conseil confidentiel pour Fixture ' + id,
              kind: 'offer',
              email: '',
              description: '',
              emailSubject: '',
              contactName: '',
              notes: '',
              website: '',
              createdAt: '',
              status: 'ready',
              offerUrl: 'https://jobs.smartrecruiters.com/Example/' + id,
            })),
          ),
        );
        window.boards = [];
        window.EventSource = class extends EventSource {
          constructor(url) {
            super(url);
            this.addEventListener('message', (e) => window.boards.push(JSON.parse(e.data)));
          }
        };
      },
      { ...defaultProfile, name: 'Camille Test', email: 'camille@example.org' },
    );
    await page.goto(url);
    const nav = (name) => page.locator('nav').getByRole('button', { name }).click();
    await nav('Sessions');
    const board = page.locator('.live');
    await board.getByText('Voir la démo').click();
    assert.equal(await board.locator('.live-cursor').count(), 2);
    await board.getByText('Pause démo').click();
    await board.getByLabel('Lecture').selectOption('2');
    await board.getByText('Reprendre la démo').click();
    await board.locator('.live-click').first().waitFor();
    await board.getByText('Quitter la démo').click();
    const queue = async () => await (await fetch(url + '/api/queue')).json();
    assert.deepEqual(await queue(), []);
    await nav(/Mes candidatures/);
    await page.locator('thead input').check();
    const parallel = page.getByLabel('Sites en parallèle');
    assert.equal(await parallel.inputValue(), '2');
    await parallel.selectOption('1');
    await parallel.selectOption('2');
    const received = Promise.withResolvers();
    page.once('dialog', (d) => {
      received.resolve(d.message());
      return d.accept();
    });
    await page.getByText('Enchaîner les sites (2)').click();
    assert.match(await received.promise, /2 à la fois/);
    await board.getByText('2 en direct').waitFor();
    await page.waitForFunction(() => window.boards.at(-1)?.held.length === 2);
    await board.getByText('prérempli', { exact: true }).nth(1).waitFor();
    const live = await page.evaluate(() => window.boards);
    assert.ok(!/camille|fixture|@|https:|confidentiel|private-label/i.test(JSON.stringify(live)));
    assert.ok(live.some((b) => b.runs.length === 2 && b.runs.every((r) => !r.result && r.frames.length)));
    const runs = live.at(-1).runs;
    assert.equal(new Set(runs.map((r) => r.slot)).size, 2);
    for (const run of runs) {
      assert.equal(run.result.state, 'prérempli');
      assert.deepEqual(
        run.frames.map((f) => f.field || f.action),
        ['open', 'first', 'last', 'email', 'next', 'cv', 'letter'],
      );
      assert.ok(run.frames.every((f) => f.done));
      assert.ok(run.frames[1].layout.target[0] < run.frames[2].layout.target[0]);
      assert.equal(run.frames[5].step, 2);
    }
    await board.getByText('Voir dans Chrome').first().click();
    await page.getByText('Formulaire affiché dans Chrome.').waitFor();
    await page.getByRole('button', { name: 'À vérifier (2)' }).click();
    await page.getByRole('button', { name: 'Tous les dossiers' }).click();
    await nav(/Mes candidatures/);
    await nav('Sessions');
    await board.getByText('Revoir les gestes').first().click();
    await board.getByText('Relecture', { exact: true }).waitFor();
    await board.locator('.live-click').first().waitFor();
    await board.getByText('Fin de la relecture').click();
    const rows = await queue();
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.attempts === 1 && r.state === 'prérempli'));
    assert.deepEqual(errors, []);
  },
);
