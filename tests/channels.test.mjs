import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { recruitmentEmail, siteUrl } from '../shared/contact.ts';
import { posting } from '../shared/posting.ts';

test('adresses de candidature explicites uniquement', () => {
  assert.equal(recruitmentEmail('Envoyez votre CV à emploi@example.org'), 'emploi@example.org');
  assert.equal(recruitmentEmail('Contact : DPO@example.org'), '');
  assert.equal(recruitmentEmail('Pour votre handicap : jobs@example.org'), '');
  assert.equal(recruitmentEmail('jobs@example.org et recrutement@example.org'), '');
  assert.equal(recruitmentEmail('Questions sur nos produits : client@example.org'), '');
  assert.equal(siteUrl({ offerUrl: 'javascript:void(0)', website: '' }), '');
  assert.equal(posting('https://jobs.smartrecruiters.com.example.org/Test/123'), undefined);
  assert.equal(posting('https://jobs.smartrecruiters.com/Test/123-titre?oga=true').id, '123');
});

test('formulaire fictif Chrome, pièces et arrêt sur consentement', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/flow-site-');
  process.env.FLOW_DATA = dir;
  const { fillWeb, canSubmit } = await import('../server/web.ts');
  const { db } = await import('../server/store.ts');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(async () => {
    await browser.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  const url = 'https://jobs.smartrecruiters.com/Test/123';
  await page.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<form method="post"><input name="firstName"><input name="lastName"><input type="email" name="email"><input type="file" name="resume"><input type="file" name="coverLetter"><textarea name="cover_letter"></textarea><button type="submit">Envoyer ma candidature</button></form>',
    }),
  );
  await page.goto(url);
  const packet = {
    url,
    profile: { name: 'Test Exemple', email: 'test@example.org' },
    cv: Buffer.from('fake'),
    cover: Buffer.from('fake'),
    letter: 'Lettre de test',
  };
  assert.equal(await fillWeb(page, packet), 6);
  assert.deepEqual(
    await page.locator('input').evaluateAll((nodes) => nodes.map((n) => n.files?.[0]?.name || n.value)),
    ['Test', 'Exemple', 'test@example.org', 'CV.pdf', 'Lettre.pdf'],
  );
  assert.equal(await canSubmit(page, url), false);
  process.env.AUTHORIZED_APPLICATION_URLS = url;
  assert.equal(await canSubmit(page, url), true);
  await page
    .locator('form')
    .evaluate((f) => f.insertAdjacentHTML('beforeend', '<input type="checkbox" name="consent">'));
  assert.equal(await canSubmit(page, url), false);
  assert.equal(await page.locator('[name=consent]').isChecked(), false);
});

test('étapes successives, rendu différé et arrêt sur contrôle sans dépôt', async (t) => {
  const { advance } = await import('../server/web.ts');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'https://jobs.smartrecruiters.com/Test/123';
  await page.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<button id="start">Postuler</button>
 <script>document.querySelector('#start').onclick=()=>{
 document.body.innerHTML='<form><input formcontrolname="firstName"><input name="lastName"><button type="button">Continuer</button></form>';
 document.querySelector('button').onclick=()=>{
 document.body.innerHTML='<form method="post"><input type="email" name="email"><input type="email" name="confirmEmail"><input hidden type="file" name="resume"><button type="submit">Envoyer ma candidature</button></form>';
 setTimeout(()=>document.querySelector('form').insertAdjacentHTML('afterbegin','<textarea name="coverLetter"></textarea>'),150);
 }
 }</script>`,
    }),
  );
  await page.goto(url);
  const packet = {
    url,
    profile: { name: 'Camille Exemple', email: 'test@example.org' },
    cv: Buffer.from('pdf'),
    cover: Buffer.from('pdf'),
    letter: 'Lettre test',
  };
  const result = await advance(page, packet);
  assert.equal(result.total, 6);
  assert.equal(await page.locator('textarea').inputValue(), 'Lettre test');
  assert.equal(await page.locator('input[name=confirmEmail]').inputValue(), 'test@example.org');
  assert.equal(await page.locator('input[type=file]').evaluate((e) => e.files.length), 1);
  await page.setContent(
    '<form><div class="captcha"></div><input name="email"><button type="button">Suivant</button></form>',
  );
  assert.match((await advance(page, packet)).message, /sécurité/);
  assert.equal(await page.locator('input').inputValue(), '');
  await page.setContent(
    '<input name="email"><input type="checkbox" name="consent"><button type="button" onclick="this.remove()">Continuer</button>',
  );
  assert.match((await advance(page, packet)).message, /validation/);
  assert.equal(await page.locator('button').count(), 1);
});
test('spontanées filtrées et dédupliquées, adresse valide obligatoire', async () => {
  const { spontaneous } = await import('../server/spontaneous.ts');
  const f = { zone: 'idf', city: '', q: '', near: '', profile: 'administratif' };
  const row = {
    company: 'Test',
    city: 'Paris',
    email: 'jobs@example.org',
    description: 'Administratif',
    website: 'https://example.org',
  };
  assert.equal(
    spontaneous(f, [
      row,
      row,
      { ...row, email: 'non valide' },
      { ...row, city: 'Lyon', email: 'other@example.org' },
    ]).length,
    1,
  );
  assert.ok(spontaneous(f).length > 1);
});
test('les annonces classiques et les refus de candidatures spontanées sont exclus', async () => {
  const { invitedEmail } = await import('../server/spontaneous.ts');
  assert.equal(invitedEmail('Poste ouvert : recrutement@example.org'), '');
  assert.equal(invitedEmail('Nous ne prenons pas de candidatures spontanées : recrutement@example.org'), '');
  assert.equal(
    invitedEmail('Candidatures spontanées : envoyer votre CV à recrutement@example.org'),
    'recrutement@example.org',
  );
});
