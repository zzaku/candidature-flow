import { hash } from '../server/store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bpceId, bpceForm, posting } from '../shared/posting.ts';
import { sameReference } from '../server/web.ts';
import { db, sync } from '../server/store.ts';
import { allowed, grant, inspectOffer } from '../server/access.ts';
import { remembered } from '../shared/answers.ts';
const base =
  'https://emea3.recruitmentplatform.com/apply-app/pages/application-form?jobId=TEST-12345&langCode=fr_FR';
const oracle =
  'https://ekez.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/fr/sites/CX/job/12345/apply/email?utm_medium=jobboard&utm_source=BPCE_externe';
test('BPCE, diffusion publique récente, permission exacte et révocation', async () => {
  for (const url of [
    base,
    oracle,
    oracle.replace('12345', 'WORKDAY_JR12345'),
    oracle.replace('12345', 'WORKDAY_PVR12345'),
  ]) {
    assert.ok(bpceId(url));
    assert.ok(!sameReference(url.replace('12345', '12346'), url));
    assert.ok(!posting(url + '&redirect=https://example.org'));
    assert.ok(!posting(url.replace('.com/', '.com.example.org/')));
  }
  const offer = {
    id: crypto.randomUUID(),
    company: 'Entreprise test',
    offerUrl: base,
    reference: 'DEMO',
    manual: true,
    status: 'ready',
    letter: 'Entreprise test',
    position: '',
    kind: 'offer',
  };
  sync({ profile: { name: 'Test', email: 'user@example.org' }, applications: [offer] });
  assert.equal(allowed(base), false);
  assert.equal((await inspectOffer(offer)).eligible, false);
  db.prepare("insert into syncs(key,state,updated,cycle) values('bpce:bpce','complet',?,'ok')").run(
    Date.now(),
  );
  db.prepare("insert into listings values('bpce:bpce',?,?,?,'ok')").run(
    hash('DEMO|' + base),
    JSON.stringify({ ...offer, source: 'bpce', applyUrl: base }),
    Date.now(),
  );
  const check = await inspectOffer(offer);
  assert.ok(check.eligible);
  assert.equal(check.auto, true);
  const destination = bpceForm(base);
  assert.deepEqual(check.urls, [base, destination]);
  assert.ok(sameReference(destination, base));
  assert.ok(!sameReference(destination.replace('12345', '12347'), base));
  assert.ok(!sameReference(destination + '&next=other', base));
  assert.ok(!sameReference(destination.replace('bpce.', 'other.'), base));
  assert.ok(!sameReference(destination, oracle));
  assert.ok(!allowed(destination));
  assert.throws(() => grant([base.replace('12345', '12346')], true));
  grant([base], true);
  assert.ok(allowed(base));
  assert.ok(!allowed(base.replace('fr_FR', 'en_GB')));
  grant([base], false);
  assert.ok(!allowed(base));
  db.prepare("insert into listings values('bpce:bpce',?,?,?,'ok')").run(
    hash('DEMO|' + oracle),
    JSON.stringify({ ...offer, source: 'bpce', offerUrl: oracle, applyUrl: oracle }),
    Date.now(),
  );
  const login = await inspectOffer({ ...offer, offerUrl: oracle });
  assert.ok(login.eligible);
  assert.equal(login.auto, false);
  assert.deepEqual(login.urls, [oracle]);
  db.exec("update listings set data=json_set(data,'$.archive',json('true'))");
  assert.equal((await inspectOffer(offer)).eligible, false);
});
test('mémoire limitée aux champs explicites, sans consentement implicite', () => {
  assert.equal(remembered(['Code postal'], 'text'), 'postal');
  for (const attrs of [
    ['salaire'],
    ['LinkedIn', 'consent'],
    ['visa', 'disponibilité'],
    ['code de sécurité'],
    ['newsletter', 'portfolio'],
  ])
    assert.equal(remembered(attrs, 'text'), '');
  assert.equal(remembered(['Portfolio'], 'checkbox'), '');
});
test('après un changement manuel de formulaire, saisie limitée sans nouveau clic', async (t) => {
  const { chromium } = await import('playwright-core');
  const { runPage } = await import('../server/web.ts');
  const { track } = await import('../server/live.ts');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'https://jobs.smartrecruiters.com/Test/123';
  process.env.AUTHORIZED_APPLICATION_URLS = url;
  t.after(() => delete process.env.AUTHORIZED_APPLICATION_URLS);
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<form><input name="firstname"><input type="checkbox" required></form>',
    }),
  );
  const phases = [];
  let resolve;
  const waiting = new Promise((r) => (resolve = r));
  const task = runPage(
    page,
    {
      url,
      resume: true,
      profile: { name: 'Camille Test', email: 'camille@example.org', answers: { postal: '75000' } },
      live: track(300),
      guard: (phase) => {
        phases.push(phase);
        if (phase === 'manual') resolve();
      },
    },
    true,
  );
  await Promise.race([waiting, task]);
  assert.ok(phases.includes('manual'));
  assert.equal(await page.locator('[type=checkbox]').isChecked(), false);
  await page.evaluate(
    () =>
      (document.body.innerHTML =
        '<form><input name="lastname"><input name="email"><label>Code postal<input type="text"></label><button type="submit">Envoyer ma candidature</button></form>'),
  );
  assert.equal((await task).reason, 'review');
  assert.ok(phases.includes('resume'));
  assert.ok(!phases.includes('submit'));
  assert.equal(await page.locator('[name=email]').inputValue(), 'camille@example.org');
  assert.equal(await page.locator('label input').inputValue(), '75000');
});
test('extension, ajout explicite, double clic ultérieur et export sans formule active', async (t) => {
  const { chromium } = await import('playwright-core');
  const { pathToFileURL } = await import('node:url');
  const { readFile } = await import('node:fs/promises');
  const { localFile } = await import('../server/public.ts');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.chrome.tabs = {
      query: async () => [
        { title: '=Formule', url: 'https://fr.indeed.com/viewjob?jk=demo&utm_source=fixture' },
      ],
    };
    const data = {};
    window.chrome.storage = {
      local: {
        get: async (_keys, callback) => {
          callback?.(data);
          return data;
        },
        set: async (items) => Object.assign(data, items),
      },
    };
  });
  await page.goto(pathToFileURL('extension/popup.html').href);
  await page.locator('summary').click();
  await page.locator('#offerCompany').fill('Démo');
  await page.locator('#collectOffer').click();
  await page.getByText('Exporter (1)').waitFor();
  await page.locator('#collectOffer').click();
  await page.getByText('Offre déjà enregistrée.').waitFor();
  const download = page.waitForEvent('download');
  await page.locator('#exportOffers').click();
  const saved = await download;
  const rows = await localFile('csv', await readFile(await saved.path()));
  assert.equal(rows[0].offerUrl, 'https://fr.indeed.com/viewjob?jk=demo');
  assert.equal(rows[0].company, 'Démo');
  assert.ok(rows[0].position.startsWith("'="));
});
