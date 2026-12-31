import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { runPage } from '../server/web.ts';
import { smartForms } from '../server/smart.ts';
import { component } from './oneclick-fixture.mjs';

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
