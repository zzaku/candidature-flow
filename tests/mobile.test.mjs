import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { defaultProfile } from '../src/data.ts';
test('mobile, CSV local, aperçu, règle simulée et révocation', { timeout: 55000 }, async (t) => {
  const url = 'http://127.0.0.1:19098';
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: '19098' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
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
  await page.addInitScript((p) => localStorage.setItem('candidature-flow.profile.v1', JSON.stringify(p)), {
    ...defaultProfile,
    name: 'Camille Test',
    email: 'camille@example.org',
  });
  await page.goto(url);
  const navigate = async (name) => {
    await page.locator('.mobile-menu').click();
    await page.getByRole('button', { name, exact: true }).click();
  };
  await navigate('Recherche');
  await page.getByText('Gérer les portails et importer des offres').click();
  await page.locator('input[accept=".csv,.eml"]').setInputFiles({
    name: 'demo.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('entreprise;poste;ville;url\nDémonstration;Saisie;Paris;https://example.org/fake'),
  });
  await page.getByText(/1 offre\(s\) ajoutée/).waitFor();
  await page.locator('.start-search').click();
  await page.getByLabel('Sélectionner tous les résultats filtrés').check();
  await page.getByRole('button', { name: 'Aperçu (1)' }).click();
  await page.getByRole('button', { name: /Ajouter 1 brouillon/ }).waitFor();
  await page.getByText('Enregistrer et planifier cette recherche').click();
  assert.equal(await page.getByRole('combobox', { name: /Mode/ }).inputValue(), 'simulation');
  await page.getByRole('button', { name: 'Enregistrer la recherche', exact: true }).click();
  await page.getByText(/Recherche enregistrée/).waitFor();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.equal(await fits(), true);
  await navigate('Sessions');
  await page.getByText('Voir la démo').click();
  assert.equal(await page.locator('.live-cursor').count(), 2);
  assert.equal(await fits(), true);
  await page.getByText('Agrandir', { exact: true }).first().click();
  assert.ok(await page.locator('.enlarged .live-map').evaluate((e) => e.clientHeight >= 296));
  await page.getByText('Réduire', { exact: true }).first().click();
  await page.getByText('Quitter la démo').click();
  await page.getByRole('button', { name: 'Simuler maintenant' }).click();
  await page
    .getByText(/simulation · simulé/)
    .first()
    .waitFor({ timeout: 26000 });
  assert.equal(await fits(), true);
  await page.getByRole('button', { name: 'Révoquer' }).click();
  await page
    .getByText(/révoquée/)
    .first()
    .waitFor();
  await navigate('Recherche');
  await page.getByText('Gérer les portails et importer des offres').click();
  await page.locator('input[accept=".csv,.eml"]').setInputFiles({
    name: 'demo2.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'entreprise;poste;ville;url\n' +
        Array.from({ length: 11 }, (_, i) => 'Démo;Poste ' + i + ';Paris;https://example.org/page/' + i).join(
          '\n',
        ),
    ),
  });
  await page.getByText(/11 offre\(s\) ajoutée/).waitFor();
  await page.locator('.start-search').click();
  await page
    .getByRole('checkbox', { name: /^Inclure / })
    .first()
    .check();
  await page.getByRole('button', { name: 'Suivant', exact: true }).click();
  await page.getByRole('button', { name: 'Précédent', exact: true }).waitFor();
  await page
    .getByRole('checkbox', { name: /^Inclure / })
    .last()
    .check();
  await page.getByRole('button', { name: 'Aperçu (2)' }).click();
  await page.getByRole('button', { name: /Ajouter 2 brouillons/ }).click();
  await page.getByText('Déjà ajouté', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Précédent', exact: true }).click();
  await page.getByRole('button', { name: 'Suivant', exact: true }).waitFor();
  await page.getByText('Déjà ajouté', { exact: true }).first().waitFor();
  await page.getByLabel('Sélectionner tous les résultats filtrés').check();
  await page.getByRole('button', { name: 'Aperçu (10)' }).waitFor();
  assert.equal(await fits(), true);
});
