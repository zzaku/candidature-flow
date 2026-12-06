import { chromium, type Page } from 'playwright-core';
import { posting } from '../shared/posting.js';
import type { CandidateProfile } from '../src/types.js';
import { db } from './store.js';

type Packet = {
  uuid?: string;
  url: string;
  profile: CandidateProfile;
  letter: string;
  cv: Buffer;
  cover: Buffer;
};
const active = new Set<string>();
export function allowed(url: string) {
  return (
    !!posting(url) &&
    (process.env.AUTHORIZED_APPLICATION_URLS || '')
      .split(',')
      .map((x) => x.trim())
      .includes(url)
  );
}
export async function fillWeb(page: Page, p: Packet) {
  const origin = new URL(p.url).origin;
  const parts = p.profile.name.trim().split(/\s+/);
  const values = {
    email: p.profile.email,
    phone: p.profile.phone,
    first: parts[0],
    last: parts.slice(1).join(' '),
    name: p.profile.name,
    city: p.profile.city,
    letter: p.letter,
  };
  const mapped = await page.evaluate(
    ({ values, origin }) => {
      if (location.origin !== origin) return { count: 0, files: [] as string[] };
      const files: string[] = [];
      let count = 0;
      const used = new Set<string>();
      for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea')) {
        if (
          el.disabled ||
          el.readOnly ||
          el.value ||
          !el.getClientRects().length ||
          getComputedStyle(el).visibility === 'hidden'
        )
          continue;
        const label = [
          el.name,
          el.id,
          el.autocomplete,
          el.placeholder,
          el.getAttribute('aria-label'),
          ...[...(el.labels ?? [])].map((l) => l.innerText),
        ]
          .join(' ')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (
          /consent|captcha|password|salary|salaire|referr|reference|manager|ancien|visa|engagement|emergency|supervisor|current.company|employeur|recruiter/.test(
            label,
          )
        )
          continue;
        const key =
          el.type === 'file'
            ? /resume|curriculum|\bcv\b/.test(label)
              ? 'cv'
              : /cover|motivation/.test(label)
                ? 'cover'
                : ''
            : !['text', 'tel', 'email', 'textarea'].includes(el.type)
              ? ''
              : /first.?name|given.?name|prenom/.test(label)
                ? 'first'
                : /last.?name|family.?name|surname|nom de famille/.test(label)
                  ? 'last'
                  : /full.?name|nom complet|candidate.?name/.test(label)
                    ? 'name'
                    : /e.?mail|courriel/.test(label)
                      ? 'email'
                      : /telephone|phone|mobile|\btel\b/.test(label)
                        ? 'phone'
                        : /\bcity\b|\bville\b/.test(label)
                          ? 'city'
                          : el.type === 'textarea' && /cover.?letter|lettre de motivation/.test(label)
                            ? 'letter'
                            : '';
        if (!key || used.has(key)) continue;
        used.add(key);
        if (key === 'cv' || key === 'cover') {
          el.setAttribute('data-flow-doc', key);
          files.push(key);
          continue;
        }
        if (!values[key]) continue;
        const proto =
          el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, values[key]);
        el.setAttribute('data-flow-field', key);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        count++;
      }
      return { count, files };
    },
    { values, origin },
  );
  for (const key of mapped.files) {
    if (new URL(page.url()).origin !== origin) break;
    const el = page.locator('[data-flow-doc="' + key + '"]');
    if ((await el.count()) !== 1 || (await el.inputValue())) continue;
    await el.setInputFiles(
      {
        name: key === 'cv' ? 'CV.pdf' : 'Lettre.pdf',
        mimeType: 'application/pdf',
        buffer: key === 'cv' ? p.cv : p.cover,
      },
      { timeout: 3500 },
    );
    mapped.count++;
  }
  return mapped.count;
}
export async function canSubmit(page: Page, url: string) {
  if (!allowed(url) || page.url() !== url) return false;
  return page.evaluate(() => {
    if (
      document.querySelector(
        'iframe,[class*="captcha" i],[id*="captcha" i],input[type=checkbox],input[type=radio],select,[role=checkbox],[role=combobox],input[type=password]',
      )
    )
      return false;
    const forms = [...document.forms];
    if (forms.length !== 1) return false;
    const f = forms[0];
    const buttons = f.querySelectorAll<HTMLButtonElement>('button[type=submit]');
    const files = [...f.querySelectorAll<HTMLInputElement>('input[type=file]')];
    const names =
      f.querySelector('[data-flow-field=name]') ||
      (f.querySelector('[data-flow-field=first]') && f.querySelector('[data-flow-field=last]'));
    return (
      !!names &&
      !!f.querySelector('[data-flow-field=email]') &&
      f.method === 'post' &&
      new URL(f.action).origin === location.origin &&
      buttons.length === 1 &&
      !buttons[0].disabled &&
      !buttons[0].hasAttribute('formaction') &&
      /^(submit application|envoyer ma candidature)$/i.test(buttons[0].innerText.trim()) &&
      f.checkValidity() &&
      files.some((x) => x.dataset.flowDoc === 'cv' && x.files?.length) &&
      files.some((x) => x.dataset.flowDoc === 'cover' && x.files?.length) &&
      [...f.querySelectorAll<HTMLInputElement>('input:not([type=hidden]),textarea')].every(
        (x) => x.value.trim() && !x.disabled && (x.dataset.flowField || x.dataset.flowDoc),
      )
    );
  });
}
export async function openWeb(p: Packet, auto: boolean) {
  const ref = posting(p.url);
  if (!ref || active.has(ref.api) || active.size >= 5) throw Error();
  if (auto && !allowed(p.url)) throw Error();
  active.add(ref.api);
  let opened = false;
  try {
    const browser = await chromium.launch({ channel: 'chrome', headless: false });
    browser.on('disconnected', () => active.delete(ref.api));
    const page = await browser.newPage();
    page.once('close', () => void browser.close().catch(() => {}));
    opened = true;
    try {
      const response = await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 18000 });
      if (!response?.ok())
        return { message: 'Accès refusé ou annonce indisponible. Aucun préremplissage effectué.' };
      const same = () => {
        const u = new URL(page.url()),
          base = new URL(p.url);
        if (u.origin !== base.origin) return false;
        return (
          posting(page.url())?.api === ref.api ||
          !!(
            p.uuid &&
            base.hostname === 'jobs.smartrecruiters.com' &&
            u.pathname === '/oneclick-ui/company/' + base.pathname.split('/')[1] + '/publication/' + p.uuid
          )
        );
      };
      if (!same()) return { message: 'Redirection détectée. Vérifie la page dans Chrome.' };
      await page
        .locator('input[type=email], input[name*=first i],input[autocomplete=email]')
        .first()
        .waitFor({ timeout: 5500 })
        .catch(() => {});
      if (!same()) return { message: 'Changement de page. Termine dans Chrome.' };
      if (await page.locator('iframe[src*="captcha" i],[class*="captcha" i],[id*="captcha" i]').count())
        return { message: 'Contrôle de sécurité détecté. Termine manuellement sur le site.' };
      const count = await fillWeb(page, p);
      if (auto && count && (await canSubmit(page, p.url))) {
        db.exec('CREATE TABLE IF NOT EXISTS web_attempts (url TEXT PRIMARY KEY, created INTEGER)');
        const lock = db.prepare('INSERT OR IGNORE INTO web_attempts VALUES(?,?)').run(ref.api, Date.now());
        if (!lock.changes)
          return { message: 'Tentative précédente détectée. Aucun nouvel envoi automatique.' };
        await page.locator('form button[type=submit]').click({ timeout: 3000 });
        const confirmed = await page
          .getByText(
            /merci pour votre candidature|your application has been submitted|we have received your application/i,
          )
          .first()
          .waitFor({ timeout: 10000 })
          .then(
            () => true,
            () => false,
          );
        return {
          confirmed,
          message: confirmed
            ? 'Réception confirmée sur le site.'
            : 'Envoi tenté, réception non confirmée. Vérifie Chrome avant toute nouvelle tentative.',
        };
      }
      return {
        message: count
          ? count + ' champ(s) prérempli(s). Vérifie et termine dans Chrome.'
          : 'Formulaire non reconnu. Termine sur le site ouvert dans Chrome.',
      };
    } catch {
      return { message: 'Vérifie la fenêtre Chrome. Aucune réception confirmée.' };
    }
  } finally {
    if (!opened) active.delete(ref.api);
  }
}
