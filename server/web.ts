import type { batchChoices } from './smartChoices.js';
import { oneClick } from './oneClick.js';
import { smartEntry, smartEntrySelector, smartForms, smartFailure } from './smart.js';
import { allowed } from './access.js';
export { allowed } from './access.js';
import { fieldResolver, fieldDescriptor } from './fieldHelp.js';
import { chromium, type Page } from 'playwright-core';
import { platformApplication } from './bpceForm.js';
import type { Choices } from '../shared/bpce.js';
import { challenge, bpceRoute } from './bpceNotices.js';
import { posting, bpceId, bpceForm } from '../shared/posting.js';
import type { CandidateProfile } from '../src/types.js';
import '../extension/fields.js';
import { clearPointer, point } from './pointer.js';
import { holdWindow, type Tracker } from './live.js';
import { windowLimit } from '../shared/live.js';
declare global {
  var classifyFlowField: (attributes: string[], type: string) => string;
}
export type Packet = {
  choices?: ReturnType<typeof batchChoices>;
  bpce?: Choices;
  url: string;
  uuid?: string;
  profile: CandidateProfile;
  letter: string;
  cv: Buffer;
  cover: Buffer;
  guard?: (phase: string) => void;
  live?: Tracker;
  resume?: boolean;
  fallback?: boolean;
  resolveField?: ReturnType<typeof fieldResolver>;
};
export type Outcome = {
  reason: string;
  unavailable?: boolean;
  confirmed?: boolean;
  uncertain?: boolean;
  filled?: boolean;
};
const selector = 'input:not([type=hidden],[type=button],[type=submit]),textarea,select';
const root = 'form[data-flow-root]';
const submit = root + ' button[type=submit]';
const portals = {
  'jobs.lever.co': /thank you for applying|your application has been submitted|merci pour votre candidature/i,
  'jobs.smartrecruiters.com':
    /your application has been submitted|merci pour votre candidature|we have received your application/i,
  'boards.greenhouse.io':
    /thank you for applying|application has been received|merci pour votre candidature/i,
  'job-boards.greenhouse.io':
    /thank you for applying|application has been received|merci pour votre candidature/i,
};
export function sameReference(link: string, initial: string, uuid?: string) {
  const a = posting(initial);
  if (!a) return false;
  if (bpceId(initial)) return bpceRoute(link, initial);
  try {
    const u = new URL(link),
      base = new URL(initial);
    if (u.origin !== base.origin || u.username || u.password) return false;
    return posting(link)?.api === a.api || smartForms(initial, uuid).includes(link);
  } catch {
    return false;
  }
}
function safe(page: Page, p: Packet) {
  return sameReference(page.url(), p.url, p.uuid) && (!p.guard || allowed(page.url()));
}
async function inspect(page: Page) {
  return page.evaluate((selector) => {
    const forms = [...document.forms].filter(
      (f) =>
        !f.closest('header,nav,[role=search]') &&
        !/newsletter|search|subscribe/i.test(f.id + ' ' + f.name + ' ' + f.getAttribute('role')),
    );
    const plausible = forms.filter((f) =>
      [...f.querySelectorAll(selector)].some(
        (x) =>
          x.getAttribute('type') === 'file' ||
          /name|prenom|\bnom\b|lettre|resume|cover|phone|telephone/i.test(
            [...x.attributes].map((a) => a.value).join(' ') + (x.closest('label')?.innerText || ''),
          ),
      ),
    );
    document.querySelectorAll('[data-flow-root],[data-flow-index]').forEach((x) => {
      x.removeAttribute('data-flow-root');
      x.removeAttribute('data-flow-index');
    });
    const f =
      plausible.length === 1
        ? plausible[0]
        : forms.length === 1 &&
            forms[0].querySelector('input[type=email],input[name=email]') &&
            forms[0].querySelector('button[type=button]')
          ? forms[0]
          : null;
    if (!f) return [];
    f.dataset.flowRoot = 'yes';
    return [...f.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)]
      .filter(
        (el) =>
          !el.disabled &&
          (el.type === 'file' ||
            (el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')),
      )
      .map((el, i) => {
        el.dataset.flowIndex = String(i);
        const attrs = [
          'aria-label',
          'role',
          'placeholder',
          'name',
          'id',
          'autocomplete',
          'formcontrolname',
          'data-test',
          'data-testid',
        ].map((k) => el.getAttribute(k) || '');
        const labels = [...(el.labels || [])].map((l) => l.innerText);
        const aria = (el.getAttribute('aria-labelledby') || '')
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent || '');
        return {
          attrs: [...attrs, ...labels, ...aria],
          type: el.type,
          required:
            el.required || el.getAttribute('aria-required') === 'true' || labels.some((l) => l.includes('*')),
          value: el.value,
          readOnly: 'readOnly' in el && el.readOnly,
          key: el.dataset.flowField || el.dataset.flowDoc,
          index: i,
        };
      });
  }, selector);
}
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
async function fill(page: Page, p: Packet) {
  let count = 0,
    reason = '';
  if (!safe(page, p) || (await page.locator(challenge).count())) return { count, reason: 'destination' };
  const parts = p.profile.name.trim().split(/\s+/);
  const values: Record<string, string> = {
    first: p.profile.givenName?.trim() || parts[0],
    last: p.profile.familyName?.trim() || parts.slice(1).join(' '),
    name: p.profile.name,
    email: p.profile.email,
    phone: p.profile.phone,
    city: p.profile.city,
    letter: p.letter,
  };
  if (
    (p.profile.givenName || p.profile.familyName) &&
    (!p.profile.givenName?.trim() ||
      !p.profile.familyName?.trim() ||
      ![values.first + ' ' + values.last, values.last + ' ' + values.first].some(
        (v) => norm(v) === norm(values.name),
      ))
  )
    return { count, reason: 'conflict' };
  const resolveField = (p.resolveField ??= fieldResolver(p.profile.answers));
  const fields = await inspect(page);
  if (!fields.length) return { count, reason: 'ambiguous' };
  const action = await page.locator(root).evaluate((e) => (e as HTMLFormElement).action);
  if (!sameReference(action, p.url, p.uuid) || (p.guard && !allowed(action)))
    return { count, reason: 'destination' };
  const keys: string[] = [];
  for (const field of fields) {
    const meta = fieldDescriptor.safeParse({ attrs: field.attrs, type: field.type });
    const key = meta.success
      ? await resolveField(meta.data)
      : globalThis.classifyFlowField(field.attrs, field.type);
    if (p.profile.answers && Object.hasOwn(p.profile.answers, key))
      values[key] = p.profile.answers[key as keyof typeof p.profile.answers]!;
    keys.push(key);
  }
  // An asynchronous label lookup must not authorize a changed form.
  if (
    !safe(page, p) ||
    JSON.stringify(await inspect(page)) !== JSON.stringify(fields) ||
    (await page.locator(root).evaluate((e) => (e as HTMLFormElement).action)) !== action
  )
    return { count, reason: 'conflict' };
  const phone = (s: string) => s.replace(/[^+0-9]/g, '').replace(/^00/, '+');
  for (const field of fields) {
    const key = keys[field.index];
    if (
      field.value &&
      field.type !== 'select-one' &&
      values[key] &&
      (key === 'phone' ? phone(field.value) !== phone(values[key]) : norm(field.value) !== norm(values[key]))
    )
      return { count, reason: 'conflict' };
  }
  const used = new Set<string>();
  for (const field of fields) {
    const key = keys[field.index];
    const el = page.locator(root + ' [data-flow-index="' + field.index + '"]');
    if (key === 'optional' && !field.required) continue;
    if (['unknown', 'sensitive', 'optional'].includes(key)) {
      reason = 'validation';
      continue;
    }
    if (used.has(key) && !(key === 'email' && /confirm|verif/i.test(field.attrs.join(' ')))) {
      reason = 'ambiguous';
      continue;
    }
    used.add(key);
    if (!safe(page, p) || (await page.locator(challenge).count())) return { count, reason: 'captcha' };
    if (field.type === 'file') {
      if (field.value) {
        if (field.key !== key) reason = 'conflict';
        continue;
      }
      const buffer = key === 'cv' ? p.cv : p.cover;
      if (!buffer) {
        reason = 'validation';
        continue;
      }
      const uploaded = await point(p.live, el, 'upload', key);
      if (!safe(page, p) || (await page.locator(challenge).count())) return { count, reason: 'validation' };
      if (await el.inputValue()) return { count, reason: 'conflict' };
      p.guard?.('upload');
      await el.setInputFiles(
        { name: key === 'cv' ? 'CV.pdf' : 'Lettre.pdf', mimeType: 'application/pdf', buffer },
        { timeout: 4000 },
      );
      await page
        .locator('[aria-busy=true],progress:not([value]),[role=progressbar]')
        .first()
        .waitFor({ state: 'hidden', timeout: 8000 });
      if (
        !(await el.evaluate((e, size) => (e as HTMLInputElement).files?.[0]?.size === size, buffer.length))
      ) {
        reason = 'validation';
        continue;
      }
      await el.evaluate((e, k) => (e.dataset.flowDoc = k), key);
      uploaded();
      count++;
      continue;
    }
    const value = values[key];
    if (!value) {
      reason = 'validation';
      continue;
    }
    if (!field.value && !field.readOnly) {
      if (field.type === 'select-one') {
        const options = await el.locator('option').allTextContents();
        const matching = options.filter((s) => norm(s) === norm(value));
        if (matching.length !== 1) {
          reason = 'validation';
          continue;
        }
        const selected = await point(p.live, el, 'select', key);
        if (!safe(page, p) || (await page.locator(challenge).count())) return { count, reason: 'validation' };
        if (await el.inputValue()) return { count, reason: 'conflict' };
        p.guard?.('fill');
        await el.selectOption({ label: matching[0] });
        selected();
      } else {
        const filled = await point(p.live, el, 'fill', key);
        if (!safe(page, p) || (await page.locator(challenge).count())) return { count, reason: 'validation' };
        if (await el.inputValue()) return { count, reason: 'conflict' };
        p.guard?.('fill');
        await el.fill(value, { timeout: 3500 });
        filled();
        if (key === 'city' && (await el.getAttribute('role')) === 'combobox') {
          const option = page.getByRole('option', { name: value, exact: true });
          await option.first().waitFor({ timeout: 3000 });
          if ((await option.count()) !== 1) return { count, reason: 'ambiguous' };
          const clicked = await point(p.live, option, 'option', key);
          if (!safe(page, p) || (await page.locator(challenge).count()))
            return { count, reason: 'validation' };
          p.guard?.('fill');
          await option.click();
          clicked();
        }
      }
      count++;
    }
    const actual =
      field.type === 'select-one' ? await el.locator('option:checked').innerText() : await el.inputValue();
    if (key === 'phone' ? phone(actual) !== phone(value) : norm(actual) !== norm(value)) {
      reason = 'conflict';
      continue;
    }
    await el.evaluate((e, k) => (e.dataset.flowField = k), key);
  }
  return { count, reason };
}
export async function fillWeb(page: Page, p: Packet) {
  return (await fill(page, p)).count;
}
export async function decision(page: Page, url: string, evidence = new Set<string>(), uuid?: string) {
  if (!sameReference(page.url(), url, uuid) || !allowed(url) || !allowed(page.url())) return 'destination';
  if (await page.locator(challenge).count()) return 'captcha';
  if ((await page.locator(root).count()) !== 1 || (await page.locator(submit).count()) !== 1)
    return 'ambiguous';
  const action = await page.locator(root).evaluate((e) => (e as HTMLFormElement).action);
  if (!sameReference(action, url, uuid) || !allowed(action)) return 'destination';
  return page.locator(root).evaluate(
    (form, previous) => {
      const f = form as HTMLFormElement,
        b = f.querySelector<HTMLButtonElement>('button[type=submit]')!;
      if (
        f.method !== 'post' ||
        b.disabled ||
        b.hasAttribute('formaction') ||
        b.hasAttribute('formtarget') ||
        b.hasAttribute('formmethod') ||
        f.target ||
        !b.getClientRects().length ||
        !/^(submit application|envoyer ma candidature)$/i.test(b.innerText.trim()) ||
        f.querySelectorAll('button:not([type=button]),input[type=submit]').length !== 1
      )
        return 'ambiguous';
      if (
        !f.checkValidity() ||
        f.querySelector(
          'iframe,input[type=checkbox],input[type=radio],[role=checkbox],[aria-invalid=true],[aria-busy=true],[role=alert]:not(:empty)',
        )
      )
        return 'validation';
      const evidence = new Set(previous);
      for (const x of [
        ...f.querySelectorAll<HTMLInputElement>(
          'input:not([type=hidden],[type=submit],[type=button]),textarea,select',
        ),
      ]) {
        if (x.disabled || (!x.getClientRects().length && x.type !== 'file')) continue;
        const key = x.dataset.flowField || x.dataset.flowDoc;
        if (
          !key &&
          !x.required &&
          x.getAttribute('aria-required') !== 'true' &&
          /linkedin|portfolio|github/i.test(x.name + ' ' + x.id + ' ' + x.getAttribute('aria-label'))
        )
          continue;
        if (!key || !x.value.trim() || (x.type === 'file' && !x.files?.length)) return 'validation';
        evidence.add(key);
      }
      return (evidence.has('name') || (evidence.has('first') && evidence.has('last'))) &&
        evidence.has('email') &&
        evidence.has('cv') &&
        (evidence.has('letter') || evidence.has('cover'))
        ? ''
        : 'validation';
    },
    [...evidence],
  );
}
export async function canSubmit(page: Page, url: string, evidence = new Set<string>()) {
  return !(await decision(page, url, evidence));
}
async function stable(page: Page) {
  await page.waitForFunction(
    () => {
      const w = window as any;
      const signature =
        document.body.innerHTML.length + '|' + document.querySelectorAll('input,textarea,select').length;
      if (w.flowSignature !== signature) {
        w.flowSignature = signature;
        w.flowStart = performance.now();
      }
      return (
        performance.now() - w.flowStart > 300 &&
        !document.querySelector('[aria-busy=true],[role=progressbar]')
      );
    },
    null,
    { timeout: 6500 },
  );
}
const halt = (reason: string) => ({
  reason,
  message: reason === 'captcha' ? 'Contrôle de sécurité.' : 'Choix ou validation à compléter dans Chrome.',
});
export async function advance(page: Page, p: Packet, signal?: AbortSignal) {
  let total = 0;
  const evidence = new Set<string>(),
    seen = new Set<string>();
  for (let step = 0; step < 8; step++) {
    if (p.live) p.live.step = step + 1;
    if (signal?.aborted || !safe(page, p)) return halt('destination');
    if (await page.locator(challenge).count()) return halt('captcha');
    await page
      .locator(
        'form input:not([type=hidden]),form textarea,button:visible,a[href*="/apply"],' + smartEntrySelector,
      )
      .first()
      .waitFor({ state: 'attached', timeout: 5500 })
      .catch(() => {});
    if (!safe(page, p)) return halt('destination');
    const smart = new URL(p.url).hostname === 'jobs.smartrecruiters.com';
    try {
      await stable(page);
    } catch (e) {
      if (smart && step === 0) return halt('smart_unavailable');
      throw e;
    }
    if (!safe(page, p)) return halt('destination');
    if (await page.locator(challenge).count()) return halt('captcha');
    if (
      smart &&
      smartForms(p.url, p.uuid).includes(page.url()) &&
      (await page.locator('oc-oneclick-form').count())
    )
      return halt('smart_component');
    if (!(await inspect(page)).length) {
      if (smart && step === 0 && posting(page.url())) {
        const action = await smartEntry(
          page,
          p.url,
          p.uuid,
          (url) => !p.guard || allowed(url),
          async () => !signal?.aborted && safe(page, p) && !(await page.locator(challenge).count()),
          p.guard,
          p.live,
        );
        if (action === 'opened') {
          seen.add('start');
          continue;
        }
        if (action) return halt(action);
      }
      if (
        !(await page
          .locator('a,button')
          .filter({ hasText: /^(postuler|postuler maintenant|apply now|apply for this job|apply)$/i })
          .count())
      ) {
        await page
          .locator('form input[type=file],form textarea,form input[name*=first i],form input[name*=prenom i]')
          .first()
          .waitFor({ state: 'attached', timeout: 3500 })
          .catch(() => {});
        if ((await inspect(page)).length) continue;
        if (smart && seen.has('start')) {
          if (
            smartForms(p.url, p.uuid).includes(page.url()) &&
            (await page.locator('oc-oneclick-form').count())
          )
            return halt('smart_component');
          // A blank app shell with no controls can follow a script/network failure.
          if (
            p.fallback &&
            safe(page, p) &&
            !(await page.locator(challenge + ',input,iframe,form').count()) &&
            !(await page.locator('body').innerText()).trim()
          )
            return halt('smart_connection');
          return halt('smart_form');
        }
      }
      const starts = page
        .locator('a:visible,button:visible')
        .filter({ hasText: /^\s*(postuler|postuler maintenant|apply now|apply for this job|apply)\s*$/i });
      // Some portals repeat a single application link in the header and footer.
      const duplicateLinks = await starts.evaluateAll(
        (nodes) =>
          nodes.length > 1 &&
          nodes.every(
            (n) =>
              n instanceof HTMLAnchorElement &&
              !n.closest('form') &&
              !n.hasAttribute('download') &&
              n.getAttribute('aria-disabled') !== 'true' &&
              n.href === (nodes[0] as HTMLAnchorElement).href,
          ),
      );
      const start = duplicateLinks ? starts.first() : starts;
      if (
        (await start.count()) !== 1 ||
        seen.has('start') ||
        (await start.evaluate((e) => !!e.closest('form')))
      )
        return halt('ambiguous');
      seen.add('start');
      const href = await start.getAttribute('href');
      if (href) {
        const next = new URL(href, page.url()).href;
        if (!sameReference(next, p.url, p.uuid) || (p.guard && !allowed(next))) return halt('destination');
        const opened = await point(p.live, start, 'open');
        if (!safe(page, p) || (await page.locator(challenge).count())) return halt('validation');
        p.guard?.('open');
        if (!(await page.goto(next, { waitUntil: 'domcontentloaded', timeout: 15000 }))?.ok())
          return halt('destination');
        opened();
      } else {
        const clicked = await point(p.live, start, 'start');
        if (!safe(page, p) || (await page.locator(challenge).count())) return halt('validation');
        p.guard?.('open');
        await start.click({ timeout: 3500 });
        clicked();
        await page.waitForSelector('form', { timeout: 5500 });
      }
      continue;
    }
    let reason = '';
    for (let i = 0; i < 3; i++) {
      const result = await fill(page, p);
      total += result.count;
      reason = result.reason;
      if (!result.count) break;
      await stable(page);
    }
    if (reason) return halt(reason);
    const fields = await inspect(page);
    for (const x of fields) if (x.key && x.value) evidence.add(x.key);
    if (!safe(page, p) || (await page.locator(challenge).count())) return halt('captcha');
    const next = page.locator(root).getByRole('button', {
      name: /^(suivant|suivante|étape suivante|continuer|next|continue|next step|review application|vérifier ma candidature)$/i,
    });
    if (!(await next.count())) return { total, evidence, steps: step + 1 };
    const signature = JSON.stringify(fields.map((x) => x.attrs));
    if (
      seen.has(signature) ||
      (await next.count()) !== 1 ||
      !(await next.isEnabled()) ||
      (await next.evaluate(
        (e) =>
          !(e instanceof HTMLButtonElement) ||
          e.type !== 'button' ||
          e.hasAttribute('formaction') ||
          !e.form?.checkValidity() ||
          new URL(e.form.action).origin !== location.origin ||
          !!e.form.querySelector('[aria-invalid=true],[role=checkbox],iframe,button[type=submit]'),
      ))
    )
      return halt('ambiguous');
    seen.add(signature);
    if (signal?.aborted) return halt('paused');
    const old = await page.locator(root).evaluate((e) => e.innerHTML);
    const clicked = await point(p.live, next, 'next');
    if (
      signal?.aborted ||
      !safe(page, p) ||
      (await page.locator(challenge).count()) ||
      (await page.locator(root).evaluate((e) => e.innerHTML)) !== old
    )
      return halt('validation');
    p.guard?.('next');
    await next.click({ timeout: 3500 });
    clicked();
    await page.waitForFunction(
      (old) => document.querySelector('form[data-flow-root]')?.innerHTML !== old,
      old,
      { timeout: 6500 },
    );
  }
  return halt('ambiguous');
}
const active = new Map<string, Page>();
const opening = new Set<string>();
export async function focus(url: string) {
  const page = active.get(posting(url)?.api || '');
  if (!page || page.isClosed()) return false;
  await page.bringToFront();
  return true;
}
let launch: ReturnType<typeof chromium.launch> | undefined;
export async function runPage(page: Page, p: Packet, auto: boolean): Promise<Outcome> {
  page.setDefaultTimeout(6000);
  const opened = p.live?.action('open');
  const smart = new URL(p.url).hostname === 'jobs.smartrecruiters.com';
  const response = await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 18000 }).catch((e) => {
    if (!smart) throw e;
    return null;
  });
  if (smart && !response?.ok())
    return { unavailable: true, reason: response ? smartFailure(response.status()) : 'smart_connection' };
  if (!response?.ok() || !safe(page, p))
    return { reason: response?.status() === 403 ? 'forbidden' : 'destination' };
  opened?.();
  if (bpceId(p.url)) {
    if (await page.locator(challenge).count()) return { reason: 'captcha' };
    if (!bpceForm(p.url)) {
      // The Oracle email screen is an authentication step with a separate legal decision.
      return { reason: 'login' };
    }
    await page
      .locator('form.apply-main-form input[name=last_name]')
      .waitFor({ timeout: 10000 })
      .catch(() => {});
    await stable(page);
    if (!safe(page, p)) return { reason: 'destination' };
    if (await page.locator(challenge).count()) return { reason: 'captcha' };
    return platformApplication(page, p, auto);
  }
  const result = await advance(page, p);
  if ('message' in result) {
    if (result.reason === 'smart_component' && smartForms(p.url, p.uuid).includes(page.url()))
      return oneClick(page, p, () => safe(page, p), auto);
    if (
      ['smart_denied', 'smart_limit', 'smart_closed', 'smart_unavailable', 'smart_connection'].includes(
        result.reason,
      )
    )
      return { unavailable: true, reason: result.reason };
    if (
      !p.resume ||
      !p.live ||
      !['validation', 'ambiguous', 'captcha'].includes(result.reason) ||
      !safe(page, p)
    )
      return { reason: result.reason };
    // Wait only for a new form after a manual step. Never replay a click or read a challenge.
    const shape = () =>
      page.evaluate(
        (s) =>
          JSON.stringify(
            [...document.querySelectorAll<HTMLInputElement>(s)]
              .filter((x) => x.getClientRects().length)
              .map((x) => [x.name, x.id, x.type]),
          ),
        selector,
      );
    const before = await shape();
    const done = p.live.action('manual');
    const until = Date.now() + 60000;
    p.guard?.('manual');
    try {
      while (Date.now() < until && !page.isClosed()) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (page.isClosed() || !safe(page, p)) break;
        if ((await page.locator(challenge).count()) || (await shape()) === before) continue;
        await stable(page);
        if (
          !safe(page, p) ||
          (await page.locator(challenge).count()) ||
          (await shape()) === before ||
          !(await inspect(page)).length
        )
          continue;
        p.guard?.('resume');
        done();
        p.live.step++;
        const resumed = await fill(page, p);
        return resumed.reason ? { reason: resumed.reason } : { filled: !!resumed.count, reason: 'review' };
      }
    } finally {
      done();
    }
    return { reason: result.reason };
  }
  if (!auto) return { filled: true, reason: 'review' };
  const reason = await decision(page, p.url, result.evidence, p.uuid);
  if (reason) return { reason };
  const proof = portals[new URL(p.url).hostname as keyof typeof portals];
  const receipt = page.getByText(proof);
  if (await receipt.count()) return { reason: 'confirmation' };
  const target = page.url();
  const check = await fill(page, p);
  if (check.count || check.reason) return { reason: 'conflict' };
  const clicked = await point(p.live, page.locator(submit), 'submit');
  if (await decision(page, p.url, result.evidence, p.uuid)) return { reason: 'conflict' };
  if (page.url() !== target || !safe(page, p) || (await receipt.count())) return { reason: 'destination' };
  p.guard?.('submit');
  try {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.ok() &&
        sameReference(r.url(), p.url, p.uuid) &&
        allowed(r.url()),
      { timeout: 12000 },
    );
    const [ack] = await Promise.all([
      response,
      page.locator(submit).click({ timeout: 3000 }).then(clicked),
      receipt.first().waitFor({ timeout: 12000 }),
    ]);
    if (ack && safe(page, p) && (await receipt.count()) === 1 && (await receipt.isVisible()))
      return { confirmed: true, reason: '' };
  } catch {}
  return { uncertain: true, reason: 'confirmation' };
}
export async function openWeb(p: Packet, auto: boolean): Promise<Outcome> {
  const ref = posting(p.url);
  const form = bpceForm(p.url);
  if (!ref || !allowed(p.url) || !p.guard || (form && !allowed(form))) return { reason: 'destination' };
  if (active.size + opening.size >= windowLimit || active.has(ref.api) || opening.has(ref.api))
    return { reason: 'windows' };
  opening.add(ref.api);
  let page: Page;
  try {
    launch ??= chromium.launch({ channel: 'chrome', headless: false }).then(
      (b) => {
        b.once('disconnected', () => {
          active.clear();
          launch = undefined;
        });
        return b;
      },
      (e) => {
        launch = undefined;
        throw e;
      },
    );
    page = await (await launch).newPage({ serviceWorkers: 'block' });
    active.set(ref.api, page);
  } catch (e) {
    if (p.fallback) return { reason: 'smart_connection', unavailable: true };
    throw e;
  } finally {
    opening.delete(ref.api);
  }
  page.on('popup', (popup) => void popup.close().catch(() => {}));
  page.once('close', () => {
    if (active.get(ref.api) === page) active.delete(ref.api);
    void page
      .context()
      .close()
      .catch(() => {});
  });
  try {
    p.guard('open');
    let blocked = false;
    let refused = '';
    if (p.uuid && new URL(p.url).hostname === 'jobs.smartrecruiters.com')
      page.on('response', (r) => {
        if (
          ['xhr', 'fetch'].includes(r.request().resourceType()) &&
          new URL(r.url()).origin === new URL(p.url).origin &&
          [401, 403, 429].includes(r.status())
        )
          refused = smartFailure(r.status());
      });
    await page.context().route('**/*', (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && (!sameReference(req.url(), p.url, p.uuid) || !allowed(req.url()))) {
        blocked = true;
        return route.abort();
      }
      return route.fallback();
    });
    const result = await runPage(page, p, auto);
    if (refused && result.unavailable && ['smart_connection', 'smart_unavailable'].includes(result.reason))
      result.reason = refused;
    if (blocked && result.reason === 'smart_connection') {
      await page.close().catch(() => {});
      return { reason: 'smart_destination', unavailable: true };
    }
    if (result.confirmed || result.unavailable) await page.close().catch(() => {});
    return result;
  } finally {
    if (p.live && !page.isClosed()) {
      await clearPointer(page);
      if (!page.isClosed()) page.once('close', holdWindow(p.live.id));
    }
  }
}
