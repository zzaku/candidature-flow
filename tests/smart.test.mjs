import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { db } from '../server/store.ts';
import { defaultProfile } from '../src/data.ts';
import { sameReference } from '../server/web.ts';
import { smartForms } from '../server/smart.ts';

const prefix = 'https://jobs.smartrecruiters.com/Example/';
test('SmartRecruiters, paramètre entreprise et publication strictement identiques', () => {
  const url = prefix + '501',
    uuid = crypto.randomUUID();
  const [base, exact] = smartForms(url, uuid);
  assert.equal(exact, base + '?dcr_ci=Example');
  for (const link of [base, exact]) assert.ok(sameReference(link, url, uuid));
  for (const link of [
    exact + '#other',
    exact + '&next=/other',
    exact + '&dcr_ci=Example',
    base + '?dcr_ci=Another',
    exact.replace('company/Example', 'company/Other'),
    exact.replace('jobs.', 'other.'),
  ])
    assert.ok(!sameReference(link, url, uuid));
  assert.ok(!sameReference(exact, url, crypto.randomUUID()));
  assert.deepEqual(smartForms(url, undefined), []);
});

test(
  'SmartRecruiters, reprise explicite, trois boutons identiques, refus isolés et envoi vérifié',
  { timeout: 85000 },
  async (t) => {
    const url = 'http://127.0.0.1:19079';
    const child = spawn(
      process.execPath,
      ['--import', './tests/smart-portal.mjs', '--import', 'tsx', 'server/index.ts'],
      { env: { ...process.env, PORT: '19079' }, stdio: ['ignore', 'pipe', 'inherit'] },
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
    const profile = { ...defaultProfile, name: 'Camille Test', email: 'camille@example.org' };
    const applications = ['501', '502', '503', '504'].map((id) => ({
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
    const response = await post('/api/workspace', { profile, applications });
    assert.equal(response.status, 200);
    const { revision } = await response.json();
    db.exec("insert into campaigns(id,state) values('previous','terminée')");
    for (const [index, a] of applications.entries()) {
      const exposed = index === 2;
      db.prepare(
        "insert into tasks(campaign,application,mode,company,state,phase,reason,exposed,payload,updated) values('previous',?,'web','Example',?,'open','ambiguous',?,?,?)",
      ).run(
        a.id,
        index === 3 ? 'annulé' : 'intervention',
        +exposed,
        JSON.stringify({ url: a.offerUrl }),
        Date.now(),
      );
      db.prepare(
        "insert into history(job,state,phase,reason,at) values(?,'intervention','open','ambiguous',?)",
      ).run(index + 1, Date.now());
    }
    const clear = '/api/tasks/clear-smart-openings';
    assert.equal((await post(clear, { ids: [1, 2], verified: false })).status, 400);
    assert.equal((await post(clear, { ids: [1, 2, 3], verified: true })).status, 409);
    assert.equal(db.prepare("select count(*) n from tasks where state='intervention'").get().n, 3);
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(13000);
    await page.addInitScript(
      ({ profile, applications, revision }) => {
        for (const [k, v] of Object.entries({ profile, applications }))
          localStorage.setItem('candidature-flow.' + k + '.v1', JSON.stringify(v));
        localStorage.setItem('flow.revision', revision);
      },
      { profile, applications, revision },
    );
    await page.goto(url);
    await page
      .getByRole('button', { name: /Sessions/ })
      .first()
      .click();
    const unlock = page.getByRole('button', { name: 'Débloquer les dossiers sans dépôt (2)' });
    page.once('dialog', (d) => d.dismiss());
    await unlock.click();
    assert.equal(db.prepare("select count(*) n from tasks where state='intervention'").get().n, 3);
    page.on('dialog', (d) => d.accept());
    await unlock.click();
    await unlock.waitFor({ state: 'hidden' });
    assert.equal(db.prepare('select state from tasks where id=3').get().state, 'intervention');
    assert.equal(db.prepare("select count(*) n from tasks where campaign!='previous'").get().n, 0);
    assert.equal((await post('/api/tasks/3/resolve', { action: 'clear', verified: true })).status, 204);
    await page.getByRole('button', { name: /Mes candidatures/ }).click();
    await page.locator('thead input').check();
    await page.getByText('Enchaîner les sites (4)').click();
    const dialog = page.locator('dialog.review');
    await dialog.getByRole('checkbox', { name: /Autoriser le clic final|Envoyer automatiquement/ }).check();
    await dialog.getByRole('button', { name: /Autoriser et continuer/ }).click();
    await page.getByRole('heading', { name: 'Sessions' }).waitFor();
    assert.equal(
      db.prepare("select count(*) n from permissions where url like '%?dcr_ci=Example'").get().n,
      4,
    );
    for (let i = 0; i < 150; i++) {
      if (
        db
          .prepare(
            "select count(*) n from tasks where campaign!='previous' and state in ('confirmé web','erreur avant transmission','intervention','incertain')",
          )
          .get().n === 4
      )
        break;
      await delay(200);
    }
    const rows = db
      .prepare("select state,reason,committed,attempts from tasks where campaign!='previous' order by id")
      .all();
    assert.deepEqual(
      rows.map((r) => [r.state, r.reason, r.committed, r.attempts]),
      [
        ['erreur avant transmission', 'smart_denied', 0, 1],
        ['confirmé web', '', 1, 1],
        ['intervention', 'smart_ambiguous', 0, 1],
        ['erreur avant transmission', 'smart_limit', 0, 1],
      ],
    );
    await page
      .getByText(/SmartRecruiters refuse/)
      .first()
      .waitFor({ state: 'attached' });
    const incidents = await (await fetch(url + '/api/live/errors')).json();
    assert.ok(incidents.some((r) => r.frames?.some((f) => f.action === 'start' && f.done)));
  },
);
