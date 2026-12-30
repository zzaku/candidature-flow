import './offline.mjs';
import { chromium } from 'playwright-core';

const regular =
  'Exemple de notice de traitement en environnement de test uniquement. Aucune candidature ne peut être déposée.';
function fixture(id) {
  if (id === 'TEST-12345') return '<div data-sitekey="test">Contrôle de sécurité</div>';
  const notice = id === 'TEST-12342' ? regular + ' Conditions modifiées' : regular;
  return `<meta charset="utf-8"><form class="apply-main-form">
 <select name="form_of_address"><option value="">Choisir</option><option>Mme</option><option>M.</option></select>
 <input name="last_name"><input name="first_name"><input name="e-mail_address">
 <select name="country-codephone__mobile_"><option value="FR">France (+33)</option></select>
 <input name="phone-numberphone__mobile_">
 </form>
 <form id="form_attached_resume_12" method="POST"><input id="upload_attached_resume_12" type="file" hidden></form>
 <form class="apply-main-form"><label>Quelques mots sur vos motivations<input name="custom_question_8624"></label></form>
 <input id="communication-preferences-channel-4:EMAIL" type="checkbox">
 <form class="dps">
 <a id="apply-dps-full-text-link" href="#apply-dps-full-text">Traitement des données personnelles pour la candidature</a>
 <select name="dps"><option value="">Choisir</option><option value="true">J'accepte</option></select>
 <a id="apply-dps-full-text-link-dps_17" href="#apply-dps-full-text">Nouvelles offres d’emploi</a>
 <select name="dps"><option value="">Choisir</option><option value="true">J'accepte</option><option value="false">Je n'accepte pas</option></select>
 </form>
 <div class="lumesse-dps-modal" hidden><div class="modal-body">${notice}</div><button class="ui-dialog-titlebar-close">Fermer</button></div>
 <div class="apply-submit-wrapper"><input type="submit" class="fakeDisabled" value="Envoyer"></div>
 <script>
 const dialog=document.querySelector('.lumesse-dps-modal');
 document.querySelectorAll('a').forEach(link=>link.onclick=e=>{e.preventDefault();dialog.hidden=false});
 dialog.querySelector('button').onclick=()=>dialog.hidden=true;
 if('${id}'==='TEST-12344')document.querySelector('[type=file]').onchange=()=>{
   dialog.querySelector('.modal-body').textContent+=' Conditions modifiées après ajout du CV';
 };
 const finish=document.querySelector('[type=submit]');
 const get=name=>document.getElementsByName(name)[0].value;
 const choices=document.getElementsByName('dps');
 choices[1].onchange=()=>{finish.classList.remove('fakeDisabled')};
 finish.onclick=async()=>{
  if(choices[0].value!=='true'||choices[1].value!=='false'||get('first_name')!=='Camille'||get('last_name')!=='Test'
   ||get('e-mail_address')!=='camille@example.org'||get('form_of_address')!=='Mme'
   ||get('phone-numberphone__mobile_')!=='612345678'||!get('custom_question_8624').includes('Entreprise test')
   ||!document.querySelector('[type=file]').files.length||document.querySelector('[type=checkbox]').checked)return;
  await fetch(location.href,{method:'POST'});
  document.body.innerHTML='<h1>Votre candidature a bien été enregistrée.</h1>';
 }
 </script>`;
}
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch({ ...options, headless: true });
  const open = browser.newPage.bind(browser);
  browser.newPage = async (opt) => {
    const page = await open(opt);
    const goto = page.goto.bind(page);
    page.goto = (url, ...args) =>
      goto(
        url.replace(
          'emea3.recruitmentplatform.com/apply-app/pages/application-form',
          'bpce.recruitmentplatform.com/application/apply.html',
        ),
        ...args,
      );
    await page.route('**/*', (route) => {
      const request = route.request(),
        url = new URL(request.url());
      const id = url.searchParams.get('jobId');
      if (url.hostname !== 'bpce.recruitmentplatform.com' || !/^TEST-1234\d$/.test(id)) return route.abort();
      if (request.method() === 'POST')
        return route.fulfill({ status: id === 'TEST-12343' ? 503 : 200, body: 'mock' });
      return route.fulfill({ contentType: 'text/html', body: fixture(id) });
    });
    return page;
  };
  return browser;
};
