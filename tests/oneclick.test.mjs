import test from 'node:test';
import { batchChoices } from '../server/smartChoices.ts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { runPage } from '../server/web.ts';
import { smartForms } from '../server/smart.ts';
import { component, steps } from './oneclick-fixture.mjs';

const url = 'https://jobs.smartrecruiters.com/Example/507';
const uuid = 'aaaaaaaa-aaaa-4444-aaaa-000000000507';
const target = smartForms(url, uuid)[1];

test('SmartRecruiters OneClick dans Chrome isolé', { timeout: 30000 }, async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let body,
    posts = 0;
  await page.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'POST') posts++;
    if (req.url() === url)
      return route.fulfill({ contentType: 'text/html', body: '<a href="' + target + '">Apply</a>' });
    if (req.url() === target) return route.fulfill({ contentType: 'text/html', body });
    return route.abort();
  });
  const packet = {
    url,
    uuid,
    profile: {
      name: 'Camille Test',
      email: 'camille@example.org',
      phone: '06 00 00 00 00',
      city: 'Paris (75)',
    },
    letter: 'Motivation Example',
    cv: Buffer.from('CV exemple'),
  };
  body = component();
  assert.equal((await runPage(page, packet, true)).reason, 'smart_consent');
  for (const [selector, expected] of [
    ['#first-name-input', 'Camille'],
    ['#last-name-input', 'Test'],
    ['#email-input', packet.profile.email],
    ['#confirm-email-input', packet.profile.email],
    ['input[type=tel]', '600000000'],
    ['input[role=combobox]', 'Paris'],
    ['textarea', packet.letter],
  ]) {
    assert.equal(await page.locator(selector).inputValue(), expected);
  }
  assert.equal(await page.locator('input[type=checkbox]').isChecked(), false);
  assert.deepEqual(
    await page.locator('input[type=file]').evaluateAll((els) => els.map((e) => e.files[0]?.name || '')),
    ['', '', 'CV.pdf'],
  );
  for (const [extra, reason] of [
    ['<div data-sitekey="guard"></div>', 'captcha'],
    ['<oc-resume-upload><input type="file"></oc-resume-upload>', 'ambiguous'],
    ['<spl-empty-state>Unavailable</spl-empty-state>', 'smart_unavailable'],
  ]) {
    body = component({ extra });
    assert.equal((await runPage(page, packet, true)).reason, reason);
    assert.equal(await page.locator('#first-name-input').inputValue(), '');
  }
  assert.equal(posts, 0);
});

test(
  'OneClick, le dernier clic exige le mode automatique et deux preuves du dépôt',
  { timeout: 30000 },
  async (t) => {
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const buttons =
      '<oc-button data-test="footer-submit"><button type="button" onclick="fetch(location.href,{method:\'POST\'}).then(()=>document.body.innerHTML=\'<h1>Merci pour votre candidature</h1>\')">Envoyer ma candidature</button></oc-button>';
    let posts = 0;
    await page.route('**/*', (route) => {
      const req = route.request();
      if (req.url() === url)
        return route.fulfill({ contentType: 'text/html', body: '<a href="' + target + '">Apply</a>' });
      if (req.url() !== target) return route.abort();
      if (req.method() === 'POST') {
        posts++;
        return route.fulfill({ status: 200, body: 'ok' });
      }
      return route.fulfill({ contentType: 'text/html', body: component({ consent: false, buttons }) });
    });
    const phases = [];
    process.env.AUTHORIZED_APPLICATION_URLS = [url, target].join(',');
    t.after(() => delete process.env.AUTHORIZED_APPLICATION_URLS);
    const packet = {
      url,
      uuid,
      profile: { name: 'Camille Test', email: 'camille@example.org', phone: '06 00 00 00 00', city: 'Paris' },
      letter: 'Motivation Example',
      cv: Buffer.from('CV exemple'),
      guard: (phase) => phases.push(phase),
    };
    assert.equal((await runPage(page, packet, false)).filled, true);
    assert.equal(posts, 0);
    assert.equal((await runPage(page, packet, true)).confirmed, true);
    assert.equal(phases.filter((p) => p === 'submit').length, 1);
    assert.equal(posts, 1);
  },
);

async function portal(t) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let body;
  let posts = 0;
  const phases = [];
  await page.route('**/*', (route) => {
    const req = route.request();
    if (req.url() === url)
      return route.fulfill({ contentType: 'text/html', body: '<a href="' + target + '">Apply</a>' });
    if (req.url() !== target) return route.abort();
    if (req.method() === 'POST') {
      posts++;
      return route.fulfill({ status: 200, body: 'ok' });
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  const packet = {
    url,
    uuid,
    profile: {
      name: 'Camille Test',
      email: 'camille@example.org',
      phone: '+33 (0)6 00 00 00 00',
      city: 'Paris (75)',
      answers: { postal: '75000' },
    },
    guard: (phase) => phases.push(phase),
    letter: 'Lettre de test',
    cv: Buffer.from('CV exemple'),
    choices: batchChoices(crypto.randomUUID(), 'Example', url),
  };
  process.env.AUTHORIZED_APPLICATION_URLS = [url, target].join(',');
  t.after(() => delete process.env.AUTHORIZED_APPLICATION_URLS);
  const run = (opts, auto = true) => {
    body = steps(opts);
    return runPage(page, packet, auto);
  };
  return { page, run, posts: () => posts, phases, packet };
}

test(
  'OneClick, liste différée, numéro reformaté, pièce remplacée, Suivant puis choix explicite et reprise',
  { timeout: 40000 },
  async (t) => {
    const { page, run, phases, posts } = await portal(t);
    const first = run({});
    await page.locator('#notice').waitFor({ timeout: 11000 });
    await page.waitForFunction(
      () =>
        document.querySelector('oc-oneclick-form').shadowRoot.querySelector('[name=zip]')?.value === '75000',
      null,
      { timeout: 3500 },
    );
    for (let i = 0; i < 30 && !phases.includes('manual'); i++) await page.waitForTimeout(100);
    assert.equal(await page.locator('#notice').isChecked(), false);
    assert.equal(posts(), 0);
    assert.ok(phases.includes('manual'), phases.join(','));
    await page.locator('#notice').check();
    assert.equal((await first).confirmed, true);
    assert.deepEqual(
      await page.evaluate(() => [
        window.citySelected,
        window.phone,
        window.moves,
        window.uploaded,
        window.postal,
        window.chosen,
        window.badOptIn,
        window.emailChoice,
      ]),
      [true, '06 00000000', 1, 'CV.pdf', '75000', '1', false, true],
    );
    assert.equal(phases.filter((p) => p === 'next').length, 1);
    assert.equal(phases.filter((p) => p === 'upload').length, 1);
    assert.equal(posts(), 1);
    // Only an identical required notice may inherit the explicit answer.
    const second = await run({ multi: false });
    assert.equal(second.confirmed, true, JSON.stringify(second));
    assert.equal(await page.evaluate(() => window.badOptIn), false);
    assert.equal(posts(), 2);
    assert.equal(
      (await run({ multi: false, notice: 'https://example.org/changed' }, false)).reason,
      'smart_consent',
    );
    assert.equal(await page.locator('#notice').isChecked(), false);
    assert.equal(posts(), 2);
  },
);

test(
  'OneClick, homonymes, pièce inattendue et bouton sans effet ne provoquent aucun envoi',
  { timeout: 40000 },
  async (t) => {
    const { page, run, posts, phases } = await portal(t);
    assert.equal((await run({ multi: false, otherCity: true }, false)).reason, 'smart_city');
    assert.equal(await page.evaluate(() => !!window.citySelected), false);
    assert.equal((await run({ file: 'Autre.pdf' }, false)).reason, 'cv_verify');
    assert.equal((await run({ locked: true })).reason, 'smart_step');
    assert.equal(await page.evaluate(() => window.moves), 1);
    assert.equal(posts(), 0);
    assert.equal(phases.includes('submit'), false);
  },
);

test(
  'OneClick, une nouvelle question obligatoire suspend la progression. Un clic synthétique ne vaut pas accord',
  { timeout: 30000 },
  async (t) => {
    const { page, run, posts, phases } = await portal(t);
    const request = run({ additional: '<label>Précise ta réponse * <input id="custom"></label>' });
    await page.locator('#custom').waitFor({ timeout: 15000 });
    for (let i = 0; i < 35 && !phases.includes('manual'); i++) await page.waitForTimeout(100);
    assert.ok(phases.includes('manual'));
    assert.equal(await page.locator('#custom').inputValue(), '');
    await page.locator('#custom').fill('Réponse personnelle');
    await page.locator('#custom').blur();
    for (let i = 0; i < 30 && phases.filter((p) => p === 'manual').length < 2; i++)
      await page.waitForTimeout(100);
    assert.equal(phases.filter((p) => p === 'manual').length, 2);
    await page.locator('#notice').evaluate((el) => el.click());
    assert.equal((await request).reason, 'smart_consent');
    assert.equal(posts(), 0);
  },
);

test('Les accords expirent avec le lot et restent propres au texte, au lien et à l’employeur', () => {
  const digest = 'f'.repeat(64);
  const choices = batchChoices('batch1', 'Example', url);
  assert.equal(choices(digest), false);
  assert.equal(choices(digest, true), true);
  assert.equal(batchChoices('batch1', 'Example', url.replace('507', '508'))(digest), true);
  assert.equal(choices('a'.repeat(64)), false);
  assert.equal(batchChoices('batch2', 'Example', url)(digest), false);
  assert.equal(batchChoices('batch1', 'Other', url)(digest), false);
  assert.equal(batchChoices('batch1', 'Example', url.replace('Example', 'Other'))(digest), false);
});
