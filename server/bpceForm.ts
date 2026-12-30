import type { Page, Locator } from 'playwright-core';
import type { Packet, Outcome } from './web.js';
import { point } from './pointer.js';
import { bpceForm } from '../shared/posting.js';
import { allowed } from './access.js';
import { hash } from './store.js';
import { challenge, dps, readNotices, sendSelector, bpceRoute } from './bpceNotices.js';

const cvSelector = 'input[type=file][id^=upload_attached_resume_]';
const personal = 'form.apply-main-form';
const textSelector = personal + ' input[name=custom_question_8624]';
const finalText =
  /^(?:merci pour votre candidature|votre candidature (?:a (?:bien )?été (?:transmise|envoyée|enregistrée|reçue)|est (?:envoyée|enregistrée))|nous avons (?:bien )?reçu votre candidature|your application has been submitted)[.!\s]*$/i;
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

// The public BPCE portal splits one application between several forms and a separate send control.
export async function platformApplication(page: Page, packet: Packet, automatic: boolean): Promise<Outcome> {
  const { profile, guard, live, url, bpce } = packet;
  const form = bpceForm(url);
  const target = page.url();
  const safe = async () =>
    !!form &&
    bpceRoute(target, url) &&
    page.url() === target &&
    allowed(url) &&
    allowed(form) &&
    !(await page.locator(challenge).count());
  if (!guard || !(await safe())) return { reason: 'destination' };
  if (automatic && !bpce) return { reason: 'choices' };
  const submit = page.locator(sendSelector);
  const receipt = page.getByText(finalText);
  const uploads = page.locator(cvSelector);
  const options = page.locator(dps);
  if ((await submit.count()) !== 1 || (await uploads.count()) !== 1 || (await receipt.count()))
    return { reason: 'unknown_form' };
  const fields = profile.name.trim().split(/\s+/);
  const first = profile.givenName?.trim() || fields[0],
    last = profile.familyName?.trim() || fields.slice(1).join(' ');
  if (
    !!profile.givenName?.trim() !== !!profile.familyName?.trim() ||
    !first ||
    !last ||
    ![first + ' ' + last, last + ' ' + first].some(
      (x) => normalize(x).toLowerCase() === normalize(profile.name).toLowerCase(),
    )
  )
    return { reason: 'conflict' };
  const mobile = profile.phone.replace(/[ .()-]/g, '').match(/^(?:0|0033|\+33)([1-9]\d{8})$/);
  const letter = normalize(packet.letter);
  const inputs: { control: Locator; key: string; value: string; select?: boolean }[] = [];
  const add = (selector: string, key: string, value: string, select = false) =>
    inputs.push({ control: page.locator(selector), key, value, select });
  add(personal + ' input[name=first_name]', 'first', first);
  add(personal + ' input[name=last_name]', 'last', last);
  add(personal + ' input[name="e-mail_address"]', 'email', profile.email);
  if (await page.locator(personal + ' input[name="phone-numberphone__mobile_"]').count()) {
    if (!mobile) return { reason: 'phone' };
    add(personal + ' select[name="country-codephone__mobile_"]', 'phone', 'France (+33)', true);
    add(personal + ' input[name="phone-numberphone__mobile_"]', 'phone', mobile[1]);
  }
  if (bpce) add(personal + ' select[name=form_of_address]', 'title', bpce.title, true);
  if ((await page.locator(textSelector).count()) !== 1 || !letter) return { reason: 'unknown_form' };
  const label = await page
    .locator(textSelector)
    .evaluate((e) => (e as HTMLInputElement).labels?.[0]?.innerText || '');
  if (!/quelques mots sur vos motivations/i.test(label)) return { reason: 'unknown_form' };
  add(textSelector, 'letter', letter);
  // An unrecognized required field or an already chosen preference stops the lot for this offer.
  const layoutOK = () =>
    page.evaluate(
      ({ personal, cvSelector, dps, sendSelector }) => {
        const forms = [
          ...document.querySelectorAll<HTMLFormElement>(
            'form.apply-main-form,form.dps,form[id^=form_attached_resume]',
          ),
        ];
        if (forms.some((f) => (f.hasAttribute('action') && f.action !== location.href) || f.target))
          return false;
        const sends = [...document.querySelectorAll('input[type=submit],button[type=submit]')].filter(
          (e) => e.getClientRects().length,
        );
        if (
          sends.length !== 1 ||
          !sends[0].matches(sendSelector) ||
          sends[0].getAttribute('value')?.trim() !== 'Envoyer' ||
          sends[0].hasAttribute('formaction') ||
          sends[0].hasAttribute('formtarget')
        )
          return false;
        const recognized = [
          'first_name',
          'last_name',
          'e-mail_address',
          'country-codephone__mobile_',
          'phone-numberphone__mobile_',
          'form_of_address',
          'custom_question_8624',
        ];
        for (const field of document.querySelectorAll<HTMLInputElement>(
          'input:not([type=hidden]),select,textarea,[role=checkbox],[role=radio]',
        )) {
          if (field.matches(cvSelector) || field.matches(dps) || field.matches(sendSelector)) continue;
          if (!field.getClientRects().length) {
            if (
              !field.disabled &&
              (field.required ||
                field.getAttribute('aria-required') === 'true' ||
                field.checked ||
                field.getAttribute('aria-checked') === 'true')
            )
              return false;
            continue;
          }
          if (field.closest(personal) && recognized.includes(field.name)) continue;
          if (
            field.required ||
            field.getAttribute('aria-required') === 'true' ||
            field.checked ||
            field.getAttribute('aria-checked') === 'true'
          )
            return false;
          if (
            field.id === 'lumesse-menu-sidebar-checkbox' ||
            field.id === 'communication-preferences-channel-4:EMAIL'
          )
            continue;
          if (
            field.closest(personal) &&
            ['custom_question_7344', 'social_networking_and_instant_messaging_accounts_linkedin'].includes(
              field.name,
            ) &&
            !field.value
          )
            continue;
          return false;
        }
        return !document.querySelector(
          'form.dps iframe,form.apply-main-form iframe[src*="captcha" i],[aria-invalid=true]',
        );
      },
      { personal, cvSelector, dps, sendSelector },
    );
  if (!(await layoutOK())) return { reason: 'unknown_form' };
  if (automatic && bpce) {
    const legal = await readNotices(page, safe).catch(() => null);
    if (!legal || legal.digest !== bpce.digest) return { reason: 'choices' };
    for (let i = 0; i < 2; i++) if (await options.nth(i).inputValue()) return { reason: 'choices' };
  }
  const valueOf = async (control: Locator, select?: boolean) =>
    select ? normalize(await control.locator('option:checked').innerText()) : await control.inputValue();
  for (const { control, value, select } of inputs) {
    if (
      (await control.count()) !== 1 ||
      !(await control.isVisible()) ||
      !(await control.isEditable()) ||
      !value
    )
      return { reason: 'validation' };
    if ((await control.inputValue()) && (await valueOf(control, select)) !== value)
      return { reason: 'conflict' };
    if (
      select &&
      (await control.locator('option').allTextContents()).filter((x) => normalize(x) === value).length !== 1
    )
      return { reason: 'validation' };
    if (
      !select &&
      (await control.evaluate((e, n) => {
        const max = (e as HTMLInputElement).maxLength;
        return max >= 0 && max < n;
      }, value.length))
    )
      return { reason: 'validation' };
  }
  if ((await uploads.inputValue()) || !packet.cv.length) return { reason: 'conflict' };
  for (const { control, key, value, select } of inputs) {
    if (await control.inputValue()) continue;
    const done = await point(live, control, select ? 'select' : 'fill', key);
    if (!(await safe()) || (await control.inputValue())) return { reason: 'conflict' };
    guard('fill');
    if (select) await control.selectOption({ label: value });
    else await control.fill(value);
    await control.blur();
    if ((await valueOf(control, select)) !== value) return { reason: 'conflict' };
    done();
  }
  if (!(await safe()) || !(await layoutOK())) return { reason: 'validation' };
  const done = await point(live, uploads, 'upload', 'cv');
  if (!(await safe()) || !(await layoutOK()) || (await uploads.inputValue())) return { reason: 'conflict' };
  guard('upload');
  await uploads.setInputFiles({ name: 'CV.pdf', mimeType: 'application/pdf', buffer: packet.cv });
  done();
  await page
    .locator('progress:not([value]):visible,[role=progressbar]:visible,[aria-busy=true]:visible')
    .first()
    .waitFor({ state: 'hidden', timeout: 8500 });
  if (!automatic || !bpce) return { reason: 'review', filled: true };
  const verifyFile = async () =>
    (await uploads.count()) === 1 &&
    (await uploads.evaluate(async (e, digest) => {
      const files = (e as HTMLInputElement).files;
      if (files?.length !== 1) return false;
      const sum = await crypto.subtle.digest('SHA-256', await files[0].arrayBuffer());
      return Array.from(new Uint8Array(sum), (v) => v.toString(16).padStart(2, '0')).join('') === digest;
    }, hash(packet.cv)));
  if (!(await verifyFile())) return { reason: 'cv_verify' };
  if (!(await safe()) || !(await layoutOK())) return { reason: 'validation' };
  // Only replay the two explicit, document-bound decisions for this batch.
  const repeated = await readNotices(page, safe).catch(() => null);
  if (!repeated || repeated.digest !== bpce.digest) return { reason: 'choices' };
  const choices = ['true', String(bpce.future)];
  for (let i = 0; i < choices.length; i++) {
    const control = options.nth(i);
    const selected = await point(live, control, 'select', 'privacy');
    if (!(await safe()) || !(await layoutOK()) || (await control.inputValue())) return { reason: 'choices' };
    guard('fill');
    await control.selectOption({ value: choices[i] });
    selected();
    if ((await control.inputValue()) !== choices[i]) return { reason: 'choices' };
  }
  const ready = async () => {
    if (!(await safe()) || !(await layoutOK()) || !(await verifyFile()) || (await receipt.count()))
      return false;
    for (const { control, value, select } of inputs)
      if ((await valueOf(control, select)) !== value) return false;
    for (let i = 0; i < 2; i++) if ((await options.nth(i).inputValue()) !== choices[i]) return false;
    return (
      (await submit.count()) === 1 &&
      (await submit.isVisible()) &&
      (await submit.isEnabled()) &&
      (await submit.evaluate(
        (e) =>
          !e.matches('.fakeDisabled,[aria-disabled=true]') &&
          [...document.querySelectorAll<HTMLFormElement>('form.apply-main-form,form.dps')].every((f) =>
            f.checkValidity(),
          ) &&
          !document.querySelector(
            '[aria-busy=true],.has-error,[role=alert]:not(:empty),.lumesse-dps-modal[aria-hidden=false]',
          ),
      ))
    );
  };
  await page
    .locator(sendSelector + ':not(.fakeDisabled):enabled')
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  if (!(await ready())) return { reason: 'validation' };
  const clicked = await point(live, submit, 'submit');
  if (!(await ready())) return { reason: 'conflict' };
  guard('submit');
  try {
    const ack = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === target && allowed(target),
      { timeout: 12000 },
    );
    const [reply] = await Promise.all([
      ack,
      submit.click({ timeout: 3300 }).then(clicked),
      receipt.first().waitFor({ timeout: 12000 }),
    ]);
    if (reply.ok() && (await safe()) && (await receipt.count()) === 1 && (await receipt.isVisible()))
      return { reason: '', confirmed: true };
  } catch {}
  return { reason: 'confirmation', uncertain: true };
}
