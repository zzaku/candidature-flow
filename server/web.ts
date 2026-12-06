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
  const mapped = await page.locator('input,textarea').evaluateAll(
    (nodes, { values, origin }) => {
      if (location.origin !== origin) return { count: 0, files: [] as string[] };
      const files: string[] = [];
      let count = 0;
      const used = new Set<string>();
      for (const el of nodes as (HTMLInputElement | HTMLTextAreaElement)[]) {
        if (
          el.disabled ||
          el.readOnly ||
          el.value ||
          (el.type !== 'file' &&
            (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden'))
        )
          continue;
        const label = [
          el.getAttribute('formcontrolname'),
          el.getAttribute('data-test'),
          el.getAttribute('data-testid'),
          el
            .getAttribute('aria-labelledby')
            ?.split(' ')
            .map((id) => document.getElementById(id)?.textContent)
            .join(' '),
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
          .toLowerCase()
          .trim();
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
                : /last.?name|family.?name|surname|nom de famille|^nom$/.test(label)
                  ? 'last'
                  : /full.?name|nom complet|candidate.?name/.test(label)
                    ? 'name'
                    : /e.?mail|courriel/.test(label)
                      ? 'email'
                      : /telephone|phone|mobile|\btel\b/.test(label)
                        ? 'phone'
                        : /\bcity\b|\bville\b/.test(label)
                          ? 'city'
                          : el.type === 'textarea' &&
                              /cover.?letter|lettre de motivation|message to (the )?hiring|message pour le recruteur|message a l.equipe de recrutement/.test(
                                label,
                              )
                            ? 'letter'
                            : '';
        if (!key || (used.has(key) && !(key === 'email' && /confirm|verif/.test(label)))) continue;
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
    if (!samePosting(page, p) || (await page.locator(challenge).count())) break;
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
export async function canSubmit(page: Page, url: string, evidence = new Set<string>()) {
  if (!allowed(url) || page.url() !== url) return false;
  return page.evaluate(
    (previous) => {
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
        (!!names || previous.includes('name') || (previous.includes('first') && previous.includes('last'))) &&
        (!!f.querySelector('[data-flow-field=email]') || previous.includes('email')) &&
        f.method === 'post' &&
        new URL(f.action).origin === location.origin &&
        buttons.length === 1 &&
        !buttons[0].disabled &&
        !buttons[0].hasAttribute('formaction') &&
        /^(submit application|envoyer ma candidature)$/i.test(buttons[0].innerText.trim()) &&
        f.checkValidity() &&
        (files.some((x) => x.dataset.flowDoc === 'cv' && x.files?.length) || previous.includes('cv')) &&
        (files.some((x) => x.dataset.flowDoc === 'cover' && x.files?.length) || previous.includes('cover')) &&
        [...f.querySelectorAll<HTMLInputElement>('input:not([type=hidden]),textarea')].every(
          (x) => x.value.trim() && !x.disabled && (x.dataset.flowField || x.dataset.flowDoc),
        )
      );
    },
    [...evidence],
  );
}
const challenge = 'iframe[src*="captcha" i],[class*="captcha" i],[id*="captcha" i],[data-sitekey]';
function samePosting(page: Page, p: Packet) {
  const u = new URL(page.url()),
    base = new URL(p.url);
  if (u.origin !== base.origin) return false;
  return (
    posting(u.href)?.api === posting(p.url)?.api ||
    !!(
      p.uuid &&
      base.hostname === 'jobs.smartrecruiters.com' &&
      u.pathname === '/oneclick-ui/company/' + base.pathname.split('/')[1] + '/publication/' + p.uuid
    )
  );
}
const blocked = 'Contrôle de sécurité détecté. Dossier suspendu, termine manuellement dans Chrome.';
const stopText = 'Traitement arrêté. Vérifie le dossier dans Chrome.';
export async function advance(page: Page, p: Packet, signal?: AbortSignal) {
  let total = 0;
  const seen = new Set<string>();
  const evidence = new Set<string>();
  for (let step = 0; step < 8; step++) {
    if (signal?.aborted) return { message: stopText };
    if (!samePosting(page, p))
      return { message: 'Changement de site ou d’annonce. Vérifie le dossier dans Chrome.' };
    if (await page.locator(challenge).count()) return { message: blocked };
    await page
      .locator('input:not([type=hidden]):visible,textarea:visible,button:visible,a[href*="/apply"]')
      .first()
      .waitFor({ timeout: 4500 })
      .catch(() => {});
    if (!samePosting(page, p) || signal?.aborted) return { message: stopText };
    if (await page.locator(challenge).count()) return { message: blocked };
    const form = page.locator('input:not([type=hidden]):visible,textarea:visible,input[type=file]');
    if (!(await form.count())) {
      const link = page.getByRole('link', {
        name: /^(postuler|postuler maintenant|apply now|apply for this job|apply)$/i,
      });
      if ((await link.count()) === 1) {
        const href = new URL((await link.getAttribute('href')) || '', page.url());
        if (
          href.origin === new URL(p.url).origin &&
          posting(href.href)?.api === posting(p.url)?.api &&
          !seen.has(href.href)
        ) {
          seen.add(href.href);
          const response = await page.goto(href.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
          if (!response?.ok()) return { message: 'Portail inaccessible. Aucun envoi.' };
          continue;
        }
      }
      const start = page.getByRole('button', {
        name: /^(postuler|postuler maintenant|apply now|apply for this job|apply)$/i,
      });
      if (
        (await start.count()) === 1 &&
        (await start.evaluate((b) => !b.closest('form'))) &&
        !seen.has('start')
      ) {
        seen.add('start');
        await start.click({ timeout: 3000 });
        await page.waitForTimeout(400);
        continue;
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      if (signal?.aborted || !samePosting(page, p)) return { message: stopText };
      if (await page.locator(challenge).count()) return { message: blocked };
      const count = await fillWeb(page, p);
      total += count;
      if (pass > 0 && !count) break;
      await page.waitForTimeout(350);
    }
    if (signal?.aborted || !samePosting(page, p)) return { message: stopText };
    if (await page.locator(challenge).count()) return { message: blocked };
    const controls = page.locator(
      'input:not([type=hidden]):visible,textarea:visible,select:visible,input[type=file]',
    );
    const snapshot = await controls.evaluateAll((nodes) =>
      nodes.map((node) => {
        const el = node as HTMLInputElement;
        return {
          key: el.dataset.flowField || el.dataset.flowDoc,
          tag: el.name || el.id || el.type,
          valid: !!el.value && el.validity.valid,
        };
      }),
    );
    for (const x of snapshot) if (x.valid && x.key) evidence.add(x.key);
    const ambiguous = await page
      .locator(
        '[role=checkbox]:visible,[role=radio]:visible,[role=combobox]:visible,[contenteditable=true]:visible,iframe:visible,[aria-invalid=true]:visible',
      )
      .count();
    const next = page.getByRole('button', {
      name: /^(suivant|suivante|étape suivante|continuer|next|continue|next step|review application|vérifier ma candidature)$/i,
    });
    if (ambiguous || snapshot.some((x) => !x.valid || !x.key))
      return {
        message: total + ' champ(s) rempli(s). Réponse, choix ou validation à compléter dans Chrome.',
      };
    if ((await next.count()) === 0) {
      return { total, evidence, steps: step + 1 };
    }
    const signature = JSON.stringify(snapshot.map((x) => x.tag));
    if (
      !snapshot.length ||
      seen.has(signature) ||
      (await next.count()) !== 1 ||
      !(await next.isEnabled()) ||
      (await next.evaluate(
        (b) =>
          (b instanceof HTMLButtonElement && b.type === 'submit' && !!b.form) ||
          b.hasAttribute('formaction') ||
          (!!b.closest('form[action]') &&
            new URL((b.closest('form') as HTMLFormElement).action).origin !== location.origin),
      ))
    )
      return { message: 'Étape ambiguë. Vérifie la suite dans Chrome.' };
    seen.add(signature);
    if (signal?.aborted) return { message: stopText };
    await next.click({ timeout: 3500 });
    await page.waitForTimeout(500);
  }
  return { message: 'Limite des étapes atteinte. Termine dans Chrome.' };
}
let launch: ReturnType<typeof chromium.launch> | undefined;
async function browserSession() {
  if (!launch) {
    launch = chromium.launch({ channel: 'chrome', headless: false });
    launch.then(
      (b) =>
        b.on('disconnected', () => {
          launch = undefined;
          active.clear();
        }),
      () => {
        launch = undefined;
      },
    );
  }
  return launch;
}
export async function openWeb(p: Packet, auto: boolean, signal?: AbortSignal) {
  const ref = posting(p.url);
  if (!ref || active.has(ref.api))
    return { message: 'Dossier déjà ouvert ou non compatible. Vérifie Chrome.' };
  if (auto && !allowed(p.url)) throw Error();
  if (signal?.aborted) return { message: stopText };
  active.add(ref.api);
  let opened = false;
  try {
    const browser = await browserSession();
    const page = await browser.newPage();
    page.once('close', () => {
      active.delete(ref.api);
      void page
        .context()
        .close()
        .catch(() => {});
    });
    opened = true;
    try {
      const response = await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 18000 });
      if (!response?.ok()) {
        const status = response?.status();
        await page.close();
        return {
          message: 'Portail inaccessible (HTTP ' + status + '). Aucun envoi. Utilise le lien direct.',
        };
      }
      const result = await advance(page, p, signal);
      if ('message' in result) return { message: result.message };
      const count = result.total;
      if (
        auto &&
        count &&
        !signal?.aborted &&
        samePosting(page, p) &&
        (await canSubmit(page, p.url, result.evidence))
      ) {
        db.exec('CREATE TABLE IF NOT EXISTS web_attempts (url TEXT PRIMARY KEY, created INTEGER)');
        if (signal?.aborted) return { message: stopText };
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
          ? count + ' champ(s) rempli(s) en ' + result.steps + ' étape(s). Vérifie et valide dans Chrome.'
          : 'Formulaire non reconnu. Termine sur le site dans Chrome.',
      };
    } catch {
      return { message: 'Vérifie la fenêtre Chrome. Aucune réception confirmée.' };
    }
  } finally {
    if (!opened) active.delete(ref.api);
  }
}
