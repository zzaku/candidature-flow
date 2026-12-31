import './offline.mjs';
import { chromium } from 'playwright-core';
const org = 'https://jobs.smartrecruiters.com';
const uuid = (id) => 'aaaaaaaa-aaaa-4444-aaaa-000000000' + id;
const endpoint = (id) => org + '/oneclick-ui/company/Example/publication/' + uuid(id) + '?dcr_ci=Example';
globalThis.fetch = async (input) => {
  const id = String(input).match(
    /^https:\/\/api\.smartrecruiters\.com\/v1\/companies\/Example\/postings\/(50[1-7])$/,
  )?.[1];
  if (!id) throw Error('offline');
  return Response.json({ id, uuid: uuid(id), name: 'Poste' });
};
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch({ ...options, headless: true });
  const open = browser.newPage.bind(browser);
  browser.newPage = async (opt) => {
    const page = await open(opt);
    await page.context().route('**/*', (route) => {
      const request = route.request(),
        url = request.url();
      if (url === org + '/Example/505') return route.abort('connectionfailed');
      if (url === org + '/Example/506') return route.fulfill({ status: 403, body: 'Accès refusé' });
      for (const id of ['501', '502', '503', '504']) {
        const href = endpoint(id);
        if (url === org + '/Example/' + id) {
          const link = '<a class="js-oneclick" href="' + href + '">  Je suis intéressé(e)  </a>';
          const different = '<a href="' + endpoint('501') + '">Je suis intéressé(e)</a>';
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body:
              '<meta charset="utf-8">' +
              link +
              '<a href="/friends">Recommander un(e) ami(e)</a>' +
              link +
              (id === '503' ? different : link),
          });
        }
        if (url !== href) continue;
        if (id === '501') return route.fulfill({ status: 403, body: 'Accès refusé' });
        if (id === '504') return route.fulfill({ status: 429, body: 'Limite' });
        if (id !== '502') return route.abort();
        if (request.method() === 'POST') {
          const body = request.postDataBuffer()?.toString() || '';
          if (
            !body.includes('Camille') ||
            !body.includes('Test') ||
            !body.includes('camille%40example.org') ||
            !body.includes('Example') ||
            !body.includes('CV.pdf')
          )
            return route.abort();
          return route.fulfill({ contentType: 'text/html', body: '<h1>Merci pour votre candidature</h1>' });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: '<form method="post"><input name="prenom"><input name="nom"><input name="email"><textarea name="coverLetter"></textarea><input type="file" name="resume"><button type="submit">Envoyer ma candidature</button></form>',
        });
      }
      return route.abort();
    });
    return page;
  };
  return browser;
};
