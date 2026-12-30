import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { recruitmentEmail } from '../shared/contact.ts';
import { advance, canSubmit } from '../server/web.ts';
test('refus prioritaire et adresse générique sans invitation', () => {
  for (const s of [
    'Ne pas envoyer de CV à recrutement@example.org. Utilisez le formulaire.',
    'jobs@example.org',
    'Envoyez votre CV à support@example.org',
    'Envoyez votre CV à rh@example.org. Candidatures uniquement via le site.',
  ])
    assert.equal(recruitmentEmail(s), '');
});
test('Lever /apply, nom répété, email conforme, champ facultatif et seconde forme', async (t) => {
  const b = await chromium.launch({ channel: 'chrome' });
  t.after(() => b.close());
  const page = await b.newPage();
  const url = 'https://jobs.lever.co/fixture/00000000-1111-2222-3333-444444444444';
  process.env.AUTHORIZED_APPLICATION_URLS = url + ',' + url + '/apply';
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<form><input name="email"></form><form method="post"><label>Nom<input id="nom" name="nom"></label><input name="prenom" value="Camille"><input name="email" value="test@example.org"><input name="linkedin"><input type="file" hidden name="resume"><textarea name="coverLetter"></textarea><button type="submit">Submit application</button></form>',
    }),
  );
  await page.goto(url + '/apply');
  const result = await advance(page, {
    profile: { name: 'Camille De Test', email: 'test@example.org' },
    letter: 'Lettre',
    cv: Buffer.from('x'),
    url,
  });
  assert.equal(await page.locator('#nom').inputValue(), 'De Test');
  assert.equal(await page.locator('input').first().inputValue(), '');
  assert.equal(result.message, undefined);
  assert.equal(await canSubmit(page, url, result.evidence), true);
});
