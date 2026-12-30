import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { PDFDocument } from 'pdf-lib';
import { defaultProfile } from '../src/data.ts';
import { sameReference } from '../server/web.ts';
test('UUID SmartRecruiters et références immuables', () => {
  const url = 'https://jobs.smartrecruiters.com/Example/987',
    uuid = crypto.randomUUID();
  const link = 'https://jobs.smartrecruiters.com/oneclick-ui/company/Example/publication/' + uuid;
  assert.ok(sameReference(link, url, uuid));
  assert.ok(!sameReference(link, url, crypto.randomUUID()));
  for (const u of [url + '1', url.replace('Example', 'Other'), url.replace('.com', '.com.example.org')])
    assert.ok(!sameReference(u, url, uuid));
});
test(
  'interface fermée après validation, API et worker Chrome sur page interceptée',
  { timeout: 45000 },
  async (t) => {
    const url = 'http://127.0.0.1:19093';
    const child = spawn(
      process.execPath,
      ['--import', './tests/portals.mjs', '--import', 'tsx', 'server/index.ts'],
      { env: { ...process.env, PORT: '19093' }, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    t.after(async () => {
      if (child.exitCode === null) {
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
    const page = await browser.newPage();
    page.setDefaultTimeout(8500);
    await page.addInitScript(
      (profile) => {
        localStorage.setItem('candidature-flow.profile.v1', JSON.stringify(profile));
        localStorage.setItem(
          'candidature-flow.applications.v1',
          JSON.stringify([
            {
              id: crypto.randomUUID(),
              company: 'Example',
              position: 'Conseil',
              letter: 'Conseil pour Example',
              kind: 'offer',
              email: '',
              description: '',
              emailSubject: '',
              contactName: '',
              notes: '',
              website: '',
              createdAt: '',
              status: 'ready',
              offerUrl: 'https://jobs.smartrecruiters.com/Example/987',
            },
          ]),
        );
      },
      { ...defaultProfile, name: 'Camille Test', email: 'camille@example.org' },
    );
    await page.goto(url);
    await page.getByRole('button', { name: /Mes candidatures/ }).click();
    await page.locator('.company-cell').first().click();
    page.once('dialog', (d) => d.accept());
    await page.getByText('Autoriser l’envoi automatique sur ce site').click();
    await page.getByRole('heading', { name: 'Sessions' }).waitFor();
    await page.close();
    let row;
    for (let i = 0; i < 50; i++) {
      [row] = await (await fetch(url + '/api/queue')).json();
      if (['confirmé web', 'incertain', 'intervention', 'exclu'].includes(row?.state)) break;
      await delay(350);
    }
    assert.equal(row?.state, 'confirmé web', JSON.stringify(row));
    const events = await (await fetch(url + '/api/sessions/' + row.campaign + '/diagnostic')).text();
    assert.ok(!/camille|Example|@|https:/i.test(events));
    assert.match(events, /envoi engagé/);
  },
);
