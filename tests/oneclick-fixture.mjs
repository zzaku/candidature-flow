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
    <oc-location-autocomplete><input type="text" role="combobox"><div role="option">Paris, France</div></oc-location-autocomplete>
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
