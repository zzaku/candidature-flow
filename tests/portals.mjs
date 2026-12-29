import { chromium } from 'playwright-core';
import './offline.mjs';
const url = 'https://jobs.smartrecruiters.com/Example/987';
process.env.AUTHORIZED_APPLICATION_URLS = url;
globalThis.fetch = async (u) => {
  if (String(u) !== 'https://api.smartrecruiters.com/v1/companies/Example/postings/987')
    throw Error('offline');
  return Response.json({ id: '987', name: 'Conseil' });
};
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch({ ...options, headless: true });
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (opt) => {
    const page = await newPage(opt);
    await page.route('**/*', (r) => {
      if (r.request().url() !== url) return r.abort();
      return r.fulfill({
        contentType: 'text/html',
        body:
          r.request().method() === 'POST'
            ? '<h1>Merci pour votre candidature</h1>'
            : '<form method="post"><input name="prenom"><input name="nom"><input name="email"><input hidden type="file" name="resume"><textarea name="coverLetter"></textarea><button type="submit">Envoyer ma candidature</button></form>',
      });
    });
    return page;
  };
  return browser;
};
