// No native form. Nested open shadow roots, two visually identical file slots,
// an avatar and an optional independent choice at the end of the application.
export const component = ({ consent = true, extra = '', buttons = '' } = {}) => `
<oc-oneclick-form>
  <oc-apply-with-resume><input type="file"></oc-apply-with-resume>
  <oc-personal-information>
    <oc-avatar><input type="file"></oc-avatar>
    <oc-input><input type="text" id="first-name-input"></oc-input>
    <oc-input><input type="text" id="last-name-input"></oc-input>
    <oc-input><input type="email" id="email-input"></oc-input>
    <oc-input><input type="email" id="confirm-email-input"></oc-input>
    <oc-phone-number><button role="combobox">+33</button><input type="tel"></oc-phone-number>
    <oc-location-autocomplete><input type="text" role="combobox"><div role="option" onclick="this.hidden=true">Paris, France</div></oc-location-autocomplete>
  </oc-personal-information>
  <oc-resume-upload><spl-dropzone><input type="file"></spl-dropzone></oc-resume-upload>
  <oc-hiring-manager-message><textarea id="hiring-manager-message-input"></textarea></oc-hiring-manager-message>
  ${consent ? '<oc-consent-decisions><input type="checkbox" required></oc-consent-decisions>' : ''}
  ${extra}
  ${buttons}
</oc-oneclick-form>
<script>
for(const name of ['oc-input','spl-dropzone','oc-resume-upload','oc-personal-information','oc-oneclick-form']){
 for (const host of document.querySelectorAll(name)) host.attachShadow({mode:'open'}).append(...host.childNodes);
}
</script>`;

// Slotted controls, an asynchronous location search, and a drop zone which
// clears the native input once the uploaded attachment appears.
export function steps({
  notice = 'https://example.org/privacy',
  multi = true,
  otherCity = false,
  file = 'CV.pdf',
  locked = false,
  additional = '',
} = {}) {
  const consent = `<oc-consent>
    <a href="${notice}">Avis de confidentialité</a>
    <oc-consent-decisions>
      <label><input id="all" type="checkbox">Tout sélectionner</label>
      <spl-checkbox><span>Vous déclarez avoir lu et accepté l’avis de confidentialité de Example.</span></spl-checkbox>
      <label><input id="sms" type="checkbox">Recevoir des SMS</label>
      <label><input id="talent" type="checkbox">Futures opportunités</label>
    </oc-consent-decisions></oc-consent>`;
  const second =
    '<label>Code postal *<input name="zip"></label><label>Ville *<select required><option value="">Choisir</option><option value="1">Paris</option></select></label>' +
    additional;
  const footer =
    '<oc-nav-first-page><oc-button data-test="footer-submit">Suivant</oc-button></oc-nav-first-page>';
  return (
    component({
      consent: false,
      extra: '<oc-web><input id="twitter-input" type="text"></oc-web>',
      buttons: footer,
    }) +
    `
  <script>
    const host=document.querySelector('oc-oneclick-form').shadowRoot;
    const person=host.querySelector('oc-personal-information').shadowRoot;
    const phone=person.querySelector('oc-phone-number');
    phone.innerHTML='<spl-select><span>+33</span></spl-select><input type="tel">';
    phone.querySelector('spl-select').attachShadow({mode:'open'}).innerHTML='<button role="combobox" aria-label="Code pays"><slot></slot></button><input role=combobox hidden>';
    phone.querySelector('input').onblur=e=>{ if(e.target.value.length===9)e.target.value='0'+e.target.value.substring(0,1)+' '+e.target.value.substring(1); };
    const city=person.querySelector('oc-location-autocomplete');
    city.innerHTML='<input role="combobox" aria-expanded="false"><ul role=listbox></ul>';
    const input=city.querySelector('input'), list=city.querySelector('ul');
    input.oninput=()=>{
      input.setAttribute('aria-expanded','true');
      list.innerHTML='<li role="option">Paris-sur-Test, France</li>';
      setTimeout(()=>{
        list.innerHTML+='<li role="option">Paris, Île-de-France, France</li><a href="#">Saisie manuelle</a>${otherCity ? '<li role="option">Paris, France</li>' : ''}';
        list.children[1].onclick=()=>{
          input.value=list.children[1].textContent;
          input.setAttribute('aria-expanded','false');
          list.replaceChildren();
          window.citySelected=true;
        };
      },220);
    };
    const slot=host.querySelector('oc-resume-upload').shadowRoot.querySelector('spl-dropzone').shadowRoot;
    slot.querySelector('input').onchange=e=>{
      window.uploaded=e.target.files[0].name;
      e.target.value='';
      setTimeout(()=>{slot.innerHTML='<input type=file><span>${file}</span><button aria-label="Supprimer le fichier">✕</button>';},550);
    };
    window.moves=0;
    function last(){
      const form=document.createElement('section'); host.append(form); form.insertAdjacentHTML('beforeend',${JSON.stringify((multi ? second : additional) + consent + footer.replace('Suivant', 'Envoyer'))});
      host.querySelector('spl-checkbox').attachShadow({mode:'open'}).innerHTML='<label><input type="checkbox" id="notice"><slot></slot>*</label>';
      const button=host.querySelector('oc-button').attachShadow({mode:'open'});
      button.innerHTML='<button type="button"><slot></slot></button>';
      button.querySelector('button').onclick=()=>{
        window.badOptIn=!!host.querySelector('#sms:checked,#all:checked,#talent:checked');
        window.emailChoice=host.querySelector('spl-checkbox').shadowRoot.querySelector('input').checked;
        window.postal=host.querySelector('[name=zip]')?.value;
        window.chosen=host.querySelector('select')?.value;
        fetch(location.href,{method:'POST',body:'Example '+window.uploaded}).then(()=>document.body.innerHTML='<h1>Merci pour votre candidature</h1>');
      };
    }
    if(${multi}){
      const button=host.querySelector('oc-button').attachShadow({mode:'open'});
      button.innerHTML='<button type="button"><slot></slot></button>';
      button.querySelector('button').onclick=()=>{
        window.moves++;
        window.phone=phone.querySelector('input').value;
        if(${locked}) return;
        setTimeout(()=>{host.replaceChildren();last();},720);
      };
    }else{
      host.querySelector('oc-nav-first-page').remove();
      last();
    }
  </script>`
  );
}
