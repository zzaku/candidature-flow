import { chromium } from 'playwright-core';
import './offline.mjs';
const prefix = 'https://jobs.smartrecruiters.com/Example/';
const ids = ['987', '988', '989'];
process.env.AUTHORIZED_APPLICATION_URLS = ids.map((id) => prefix + id).join(',');
globalThis.fetch = async (u) => {
  const id = ids.find(
    (i) => String(u) === 'https://api.smartrecruiters.com/v1/companies/Example/postings/' + i,
  );
  if (!id) throw Error('offline');
  return Response.json({ id, name: 'Conseil' });
};
const steps = `<style>form {width:540px;display:grid;grid-template-columns:1fr 1fr;gap:25px}input,button,textarea{height:36px}button{grid-column:2}textarea{grid-column:span 2}</style>
<form method="post">
<input name="prenom" placeholder="private-label"><input name="nom">
<input name="email"><button type="button">Suivant</button></form>
<script>
document.querySelector('button').onclick=()=>{
  document.forms[0].innerHTML='<input type="file" name="resume"><textarea name="coverLetter"></textarea><button type="submit">Envoyer ma candidature</button>';
};
</script>`;
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch({ ...options, headless: true });
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (opt) => {
    const page = await newPage(opt);
    await page.route('**/*', (r) => {
      const id = ids.find((i) => r.request().url() === prefix + i);
      if (!id) return r.abort();
      if (id !== '987' && r.request().method() !== 'GET') throw Error('Unexpected request in prefill');
      return r.fulfill({
        contentType: 'text/html',
        body:
          r.request().method() === 'POST'
            ? '<h1>Merci pour votre candidature</h1>'
            : id !== '987'
              ? steps
              : '<form method="post"><input name="prenom"><input name="nom"><input name="email"><input hidden type="file" name="resume"><textarea name="coverLetter"></textarea><button type="submit">Envoyer ma candidature</button></form>',
      });
    });
    return page;
  };
  return browser;
};
