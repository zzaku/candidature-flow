import { component, steps } from './oneclick-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { db } from '../server/store.ts';
import { defaultProfile } from '../src/data.ts';
import { mkdtemp, cp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const prefix = 'https://jobs.smartrecruiters.com/Example/';
test('Chrome habituel, extension MV3 et formulaires interceptés', { timeout: 80000 }, async (t) => {
  const url = 'http://127.0.0.1:19164';
  const child = spawn(
    process.execPath,
    ['--import', './tests/smart-portal.mjs', '--import', 'tsx', 'server/index.ts'],
    { env: { ...process.env, PORT: '19164' }, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) {
      child.kill();
      await once(child, 'exit');
    }
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('serveur');
    }),
  ]);
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const data = new FormData();
  data.append('cv', new Blob([await pdf.save()], { type: 'application/pdf' }), 'CV.pdf');
  assert.equal(
    (await fetch(url + '/api/cv', { method: 'POST', headers: { origin: url }, body: data })).status,
    204,
  );
  const profile = {
    ...defaultProfile,
    name: 'Camille Test',
    email: 'camille@example.org',
    answers: { postal: '75000' },
    city: 'Paris (75)',
    phone: '0600000000',
  };
  const applications = ['501', '502', '503', '504', '505', '506', '507', '508', '509'].map((id) => ({
    id: crypto.randomUUID(),
    company: 'Example',
    position: 'Poste ' + id,
    letter: 'Poste ' + id + ' pour Example',
    kind: 'offer',
    email: '',
    description: '',
    emailSubject: '',
    contactName: '',
    notes: '',
    website: '',
    createdAt: '',
    status: 'ready',
    offerUrl: prefix + id,
  }));
  const post = (path, payload) =>
    fetch(url + path, {
      method: 'POST',
      headers: { origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  // The server received the last addition before this profile was reopened.
  const prior = applications.slice(1);
  const old = await post('/api/workspace', { profile, applications: prior });
  const { revision: oldRevision } = await old.json();
  const response = await post('/api/workspace', { profile, applications, base: oldRevision });
  assert.equal(response.status, 200);
  assert.equal(
    (await post('/api/workspace', { profile, applications: prior, base: oldRevision })).status,
    409,
  );
  assert.equal(
    (
      await post('/api/workspace', {
        profile,
        applications: prior.slice(1),
        base: oldRevision,
        acceptAdditions: true,
      })
    ).status,
    409,
  );
  const combined = await post('/api/workspace', {
    profile,
    applications: prior,
    base: oldRevision,
    acceptAdditions: true,
  });
  assert.deepEqual((await combined.json()).additions, [applications[0]]);

  const scratch = await mkdtemp(join(tmpdir(), 'flow-extension-'));
  const ext = join(scratch, 'extension');
  let browser;
  t.after(async () => {
    await browser?.close();
    await rm(scratch, { recursive: true, force: true });
  });
  await cp('extension', ext, { recursive: true });
  // Limit this copy to the test server, never the active application.
  for (const f of ['manifest.json', 'worker.js', 'bridge.js']) {
    const path = join(ext, f);
    await writeFile(
      path,
      (await readFile(path, 'utf8')).replaceAll('5173', '19164').replaceAll('8787', '19164'),
    );
  }
  browser = await chromium.launchPersistentContext(join(scratch, 'profile'), {
    channel: 'chromium',
    headless: true,
    args: [
      '--disable-extensions-except=' + ext,
      '--load-extension=' + ext,
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=localhost;127.0.0.1',
    ],
  });

  const visited = [],
    sent = [];
  const fields =
    '<input name="prenom"><input name="nom"><input name="email"><label>Code postal<input type="text" name="postalCode"></label>';
  const files = '<input type="file" name="resume"><textarea name="coverLetter"></textarea>';
  const submit = '<button type="submit">Envoyer ma candidature</button>';
  await browser.route('**/*', async (r) => {
    const req = r.request();
    if (req.url().startsWith('chrome-extension://') || req.url().startsWith(url + '/')) return r.continue();
    const parts =
      /^https:\/\/jobs\.smartrecruiters\.com\/oneclick-ui\/company\/Example\/publication\/aaaaaaaa-aaaa-4444-aaaa-000000000(50[1-57-9])\?dcr_ci=Example$/.exec(
        req.url(),
      );
    if (!parts) return r.abort();
    const id = parts[1],
      html = (body) =>
        r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta charset="utf-8">' + body });
    if (req.method() === 'POST') {
      sent.push(id);
      const raw = req.postDataBuffer()?.toString() || '';
      if (!raw.includes('CV.pdf') || !raw.includes('Example')) return r.abort();
      return html('<h1>Merci pour votre candidature</h1>');
    }
    visited.push(id);
    if (id === '508' || id === '509') return html(steps());
    if (id === '507') return html(component());
    if (id === '501') return r.fulfill({ status: 403, body: 'Accès refusé' });
    if (id === '503')
      return html(
        '<form method="post">' +
          fields +
          files +
          '<input type="checkbox" required name="consent">' +
          submit +
          '</form>',
      );
    if (id === '504') return html('<div data-sitekey="test">Sécurité</div>');
    return html(
      '<form method="post">' +
        fields +
        '<button type="button">Continuer</button></form><script>document.querySelector("button").onclick=()=>{const f=document.forms[0];if(f.prenom.value==="Camille"&&f.nom.value==="Test"&&f.email.value==="camille@example.org"&&f.postalCode.value==="75000")f.innerHTML=' +
        JSON.stringify(files + submit) +
        '}</script>',
    );
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(18000);
  await page.addInitScript(
    ({ profile, applications, revision }) => {
      for (const [k, v] of Object.entries({ profile, applications }))
        localStorage.setItem('candidature-flow.' + k + '.v1', JSON.stringify(v));
      localStorage.setItem('flow.revision', revision);
    },
    { profile, applications: prior, revision: oldRevision },
  );

  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.flowChrome);
  await page
    .getByRole('button', { name: /Configuration/ })
    .first()
    .click();
  await page.getByText('Extension connectée', { exact: true }).waitFor();
  assert.equal((await (await fetch(url + '/api/chrome/status')).json()).connected, true);
  const popup = await browser.newPage();
  const worker = browser.serviceWorkers()[0];
  await popup.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
  await popup.getByText('Extension connectée', { exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await popup.locator('#manual').isVisible(), false);
  await popup.close();
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: /Mes candidatures/ }).click();
  await page.locator('tbody tr').filter({ hasText: 'Poste 501' }).first().waitFor();
  await page.locator('thead input').check();
  const last = page.locator('tbody tr').filter({ hasText: 'Poste 505' }).locator('input[type=checkbox]');
  const denied = page.locator('tbody tr').filter({ hasText: 'Poste 506' }).locator('input[type=checkbox]');
  const custom = page.locator('tbody tr').filter({ hasText: 'Poste 507' }).locator('input[type=checkbox]');
  const dynamic = page
    .locator('tbody tr')
    .filter({ hasText: /Poste 50[89]/ })
    .locator('input[type=checkbox]');
  for (const check of await dynamic.all()) await check.uncheck();
  await custom.uncheck();
  await denied.uncheck();
  await last.uncheck();
  await page.getByText('Enchaîner les sites (4)').click();
  const dialog = page.locator('dialog.review');
  const personal = dialog.getByRole('checkbox', { name: /Chrome habituel/ });
  assert.equal(await personal.isChecked(), false);
  await personal.check();
  await dialog.getByRole('checkbox', { name: /Envoyer automatiquement/ }).check();
  await dialog.getByRole('button', { name: /Autoriser et continuer/ }).click();
  await page.getByRole('heading', { name: 'Sessions' }).waitFor();
  for (let i = 0; i < 200; i++) {
    const n = db
      .prepare(
        "select count(*) n from tasks where state in ('erreur avant transmission','confirmé web','incertain','intervention','exclu','prérempli')",
      )
      .get().n;
    if (n === 4) break;
    await delay(150);
  }
  const rows = db.prepare('select state,reason,committed,attempts from tasks order by id').all();
  assert.deepEqual(
    rows.map((r) => [r.state, r.reason, r.committed, r.attempts]),
    [
      ['erreur avant transmission', 'smart_denied', 0, 1],
      ['confirmé web', '', 1, 1],
      ['intervention', 'validation', 0, 1],
      ['intervention', 'captcha', 0, 1],
    ],
  );
  assert.deepEqual(visited.sort(), ['501', '502', '503', '504']);
  assert.deepEqual(sent, ['502']);
  const manual = browser.pages().find((p) => p.url().includes('503?'));
  assert.equal(await manual.locator('[name=consent]').isChecked(), false);
  assert.equal(await manual.locator('[name=email]').inputValue(), 'camille@example.org');
  // A second batch requires a fresh choice, with no automatic submission by default.
  await page.getByRole('button', { name: /Mes candidatures/ }).click();
  await page.locator('thead input').check();
  await page.locator('thead input').uncheck();
  await last.check();
  await denied.check();
  await page.getByText('Enchaîner les sites (2)').click();
  await personal.waitFor();
  assert.equal(await personal.isChecked(), false);
  await dialog.getByText(/l’extension prend le relais/).waitFor();
  assert.equal(await dialog.getByRole('checkbox', { name: /Envoyer automatiquement/ }).isChecked(), false);
  await dialog.getByRole('button', { name: /Autoriser et continuer/ }).click();
  for (let i = 0; i < 130; i++) {
    if (db.prepare("select id from tasks where state='prérempli'").get()) break;
    await delay(150);
  }
  const job = db.prepare("select id,state,committed from tasks where state='prérempli'").get();
  assert.ok(job, JSON.stringify(db.prepare('select state,reason from tasks order by id').all()));
  assert.equal(db.prepare("select count(*) n from history where phase='fallback'").get().n, 1);
  assert.equal(db.prepare("select count(*) n from tasks where reason='smart_denied'").get().n, 2);
  assert.deepEqual(visited.sort(), ['501', '502', '503', '504', '505']);
  assert.equal(job.state, 'prérempli');
  assert.equal(job.committed, 0);
  const draft = browser.pages().find((p) => p.url().includes('505?'));
  assert.equal(await draft.locator('[type=file]').evaluate((el) => el.files[0]?.name), 'CV.pdf');
  assert.equal(await draft.locator('textarea').inputValue(), 'Poste 505 pour Example');
  assert.equal((await post('/api/form/' + job.id, {})).status, 204);
  await draft.close();
  await page.getByRole('button', { name: /Mes candidatures/ }).click();
  await page.locator('thead input').check();
  await page.locator('thead input').uncheck();
  await custom.check();
  await page.getByText('Enchaîner les sites (1)').click();
  await personal.check();
  await dialog.getByRole('checkbox', { name: /Envoyer automatiquement/ }).check();
  await dialog.getByRole('button', { name: /Autoriser et continuer/ }).click();
  for (let i = 0; i < 80; i++) {
    if (db.prepare("select id from tasks where reason='smart_consent'").get()) break;
    await delay(150);
  }
  assert.equal(db.prepare("select committed from tasks where reason='smart_consent'").get()?.committed, 0);
  const componentTab = browser.pages().find((p) => p.url().includes('507?'));
  assert.equal(await componentTab.locator('#confirm-email-input').inputValue(), 'camille@example.org');
  assert.equal(await componentTab.locator('textarea').inputValue(), 'Poste 507 pour Example');
  assert.equal(
    await componentTab.locator('oc-resume-upload input').evaluate((el) => el.files[0]?.name),
    'CV.pdf',
  );
  assert.equal(await componentTab.locator('input[type=checkbox]').isChecked(), false);
  assert.deepEqual(sent, ['502']);
  await componentTab.close();
  await page.getByRole('button', { name: /Mes candidatures/ }).click();
  await page.locator('thead input').check();
  await page.locator('thead input').uncheck();
  for (const check of await dynamic.all()) await check.check();
  await page.getByText('Enchaîner les sites (2)').click();
  await personal.check();
  await dialog.getByRole('checkbox', { name: /Envoyer automatiquement/ }).check();
  const reuse = dialog.getByRole('checkbox', { name: /Réutiliser dans ce lot/ });
  assert.equal(await reuse.isChecked(), false);
  await reuse.check();
  await dialog.getByRole('button', { name: /Autoriser et continuer/ }).click();
  await page
    .getByText(/Lis la notice et indique ton choix/)
    .first()
    .waitFor({ timeout: 18000 });
  const first = browser.pages().find((p) => /50[89][?]/.test(p.url()));
  assert.equal(await first.locator('#notice').isChecked(), false);
  assert.equal(await first.locator('[name=zip]').inputValue(), '75000');
  assert.equal(await first.evaluate(() => window.moves), 1);
  assert.equal(await first.evaluate(() => window.citySelected), true);
  assert.equal(await first.evaluate(() => window.phone), '06 00000000');
  await first.locator('#notice').check();
  for (
    let i = 0;
    i < 120 && db.prepare("select count(*) n from tasks where state='confirmé web'").get().n < 3;
    i++
  )
    await delay(200);
  assert.deepEqual(sent.sort(), ['502', '508', '509']);
  assert.equal(db.prepare("select count(*) n from tasks where state='confirmé web'").get().n, 3);
});
