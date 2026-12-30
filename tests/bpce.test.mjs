import { db, hash } from '../server/store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { defaultProfile } from '../src/data.ts';
test(
  'BPCE, sept dossiers prêts, autorisation, révocation, envoi groupé, notices et reçu',
  { timeout: 85000 },
  async (t) => {
    const url = 'http://127.0.0.1:19127';
    const child = spawn(
      process.execPath,
      ['--import', './tests/bpce-portal.mjs', '--import', 'tsx', 'server/index.ts'],
      {
        env: { ...process.env, PORT: '19127' },
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    t.after(async () => {
      if (child.exitCode === null) {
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
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 375, height: 780 } });
    page.setDefaultTimeout(9000);

    const profile = {
      ...defaultProfile,
      name: 'Camille Test',
      phone: '06 12 34 56 78',
      email: 'camille@example.org',
    };
    const applications = Array.from({ length: 7 }, (_, i) => ({
      id: crypto.randomUUID(),
      company: 'Entreprise test',
      offerUrl:
        'https://emea3.recruitmentplatform.com/apply-app/pages/application-form?jobId=TEST-1234' +
        i +
        '&langCode=fr_FR',
      reference: 'DEMO' + i,
      manual: true,
      status: 'ready',
      letter: 'Entreprise test Poste ' + i,
      position: 'Poste ' + i,
      kind: 'offer',
      email: '',
      emailSubject: '',
      website: '',
      description: '',
      contactName: '',
      notes: '',
      createdAt: new Date().toISOString(),
    }));
    db.prepare("insert into syncs(key,state,updated,cycle) values('bpce:bpce','complet',?,'ok')").run(
      Date.now(),
    );
    for (const a of applications)
      db.prepare("insert into listings values('bpce:bpce',?,?,?,'ok')").run(
        hash(a.reference + '|' + a.offerUrl),
        JSON.stringify({ ...a, source: 'bpce', applyUrl: a.offerUrl }),
        Date.now(),
      );
    await page.addInitScript(
      ({ profile, applications }) => {
        for (const [k, v] of Object.entries({ profile, applications }))
          localStorage.setItem('candidature-flow.' + k + '.v1', JSON.stringify(v));
      },
      { profile, applications },
    );
    await page.goto(url);
    await page.locator('.mobile-menu').click();
    await page.getByRole('button', { name: /Mes candidatures/ }).click();
    await page.locator('thead input').check();
    await page.getByText(/0 par e-mail · 7 sur site/).waitFor();
    await page.getByText('Enchaîner les sites (7)').click();
    await page.getByText('Autoriser et continuer (7)').waitFor();
    assert.equal(await page.locator('dialog input:checked').count(), 7);
    let prompts = 0;
    page.on('dialog', (d) => (++prompts === 1 ? d.accept() : d.dismiss()));
    await page.getByText('Autoriser et continuer (7)').click();
    await page.locator('.review').waitFor({ state: 'hidden' });
    assert.equal(prompts, 2);
    assert.equal(db.prepare('select count(*) n from permissions').get().n, 14);
    assert.equal(db.prepare('select count(*) n from tasks').get().n, 0);
    await page.locator('.mobile-menu').click();
    await page.getByRole('button', { name: /Configuration/ }).click();
    await page.getByText('Sites autorisés (14)').click();
    await page.getByRole('button', { name: 'Retirer', exact: true }).first().click();
    await page.getByText('Sites autorisés (13)').waitFor();
    const post = async (path, payload) =>
      fetch(url + path, {
        method: 'POST',
        headers: { origin: url, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    await page.locator('.mobile-menu').click();
    await page.getByRole('button', { name: /Mes candidatures/ }).click();
    const header = page.locator('thead input');
    if (await header.isChecked()) await header.uncheck();
    const checks = page.locator('tbody input[type=checkbox]');
    for (let i = 0; i < 6; i++) await checks.nth(i).check();
    await page.getByText('Enchaîner les sites (6)').click();
    const dialog = page.locator('dialog.review');
    const automatic = dialog.getByRole('checkbox', { name: /Envoyer automatiquement/ });
    assert.equal(await automatic.isChecked(), false);
    await automatic.check();
    const go = dialog.getByRole('button', { name: /continuer.*6/i });
    assert.ok(await go.isDisabled());
    await dialog.getByText('Lire les deux notices BPCE').click();
    const title = dialog.getByRole('combobox', { name: 'Civilité' });
    await title.selectOption({ label: 'Mme' });
    await dialog.locator('summary').filter({ hasText: 'Traitement des données' }).click();
    await dialog.getByText('Exemple de notice', { exact: false }).first().waitFor();
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    const legal = dialog.getByRole('checkbox', { name: /J’ai lu/ });
    assert.equal(await legal.isChecked(), false);
    await legal.check();
    assert.ok(await go.isDisabled());
    await dialog.getByRole('combobox', { name: /Autres offres/ }).selectOption('no');
    assert.ok(await go.isEnabled());
    page.removeAllListeners('dialog');
    const confirmations = [];
    page.on('dialog', (d) => {
      confirmations.push(d.message());
      return d.accept();
    });
    const capture = page.waitForRequest((r) => r.url().endsWith('/api/queue') && r.method() === 'POST');
    await go.click();
    const payload = (await capture).postDataJSON();
    assert.equal(payload.items.length, 6);
    assert.ok(payload.items.every((x) => x.auto && x.bpce.processing && x.bpce.future === false));
    assert.equal(confirmations.at(-1).match(/envoi automatique/g).length, 6);
    await page.getByRole('heading', { name: 'Sessions' }).waitFor();
    await page.close();
    for (let i = 0; i < 225; i++) {
      const n = db
        .prepare(
          "select count(*) n from tasks where state in ('confirmé web','intervention','incertain','exclu','erreur avant transmission')",
        )
        .get().n;
      if (n === 6) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const jobs = db.prepare('select state,reason,committed,attempts from tasks order by id').all();
    assert.deepEqual(
      jobs.map((x) => [x.state, x.reason, x.committed, x.attempts]),
      [
        ['confirmé web', '', 1, 1],
        ['confirmé web', '', 1, 1],
        ['intervention', 'choices', 0, 1],
        ['incertain', 'confirmation', 1, 1],
        ['intervention', 'choices', 0, 1],
        ['intervention', 'captcha', 0, 1],
      ],
    );
    const replay = await post('/api/queue', payload);
    assert.equal((await replay.json()).count, 0);
    const stale = await post('/api/queue', {
      ...payload,
      requestId: crypto.randomUUID(),
      items: [payload.items[0]],
    });
    assert.deepEqual((await stale.json()).excluded, ['choices']);
    const stored = await (await fetch(url + '/api/workspace')).json();
    const sent = {
      ...applications[0],
      id: crypto.randomUUID(),
      status: 'sent',
      email: 'rh@example.org',
      sentAt: new Date(Date.now() - 3600000).toISOString(),
    };
    const saved = await post('/api/workspace', {
      base: stored.revision,
      profile: { ...profile, skills: ['Gestion'] },
      applications: [...applications, sent],
    });
    const { revision } = await saved.json();
    const form = new FormData();
    form.append('provider', 'file');
    form.append('confirmed', 'yes');
    form.append('revision', revision);
    form.append(
      'message',
      new Blob([
        'From: rh@example.org\r\nSubject: Entretien\r\nDate: ' +
          new Date().toUTCString() +
          '\r\n\r\nTexte confidentiel',
      ]),
      'test.eml',
    );
    const response = await fetch(url + '/api/mailbox', {
      method: 'POST',
      headers: { origin: url },
      body: form,
    });
    const proposals = await response.json();
    assert.equal(proposals[0].status, 'interview');
    assert.ok(!JSON.stringify(proposals).includes('confidentiel'));
    const list = await (await post('/api/resumes', { revision, id: sent.id, label: 'Exemple' })).json();
    const version = '/api/resumes/' + list[0].id;
    assert.equal((await post(version + '/use', { reviewed: false })).status, 409);
    assert.equal((await post(version + '/use', { reviewed: true })).status, 200);
    assert.equal((await (await fetch(url + '/api/resumes')).json()).length, 2);
    assert.equal(hash(Buffer.from(await (await fetch(url + '/api/cv')).arrayBuffer())), list[0].id);
    assert.equal((await fetch(url + version, { method: 'DELETE', headers: { origin: url } })).status, 200);
    assert.equal(hash(Buffer.from(await (await fetch(url + '/api/cv')).arrayBuffer())), list[0].id);
  },
);
