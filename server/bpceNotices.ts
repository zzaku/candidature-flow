import { chromium, type Page } from 'playwright-core';
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import { hash, workspace } from './store.js';
import { bpceForm } from '../shared/posting.js';
import type { Notices } from '../shared/bpce.js';
import type { Application } from '../src/types.js';
import { verifiedBPCE } from './bpce.js';

export const challenge =
  'iframe[src*="captcha" i],[class*="captcha" i],[id*="captcha" i],[data-sitekey],input[type=password]';
export const dps = 'form.dps select[name=dps]';
export const sendSelector = '.apply-submit-wrapper input[type=submit]';
const previewed = new Map<string, { end: number; revision: string; digest: string; ids: Set<string> }>();
export function reviewed(requestId: string, revision: string, id: string, digest: string) {
  const entry = previewed.get(requestId);
  return (
    !!entry &&
    entry.end > Date.now() &&
    entry.revision === revision &&
    entry.digest === digest &&
    entry.ids.has(id)
  );
}
export function bpceRoute(link: string, initial: string) {
  return link === initial || link === bpceForm(initial);
}
export async function readNotices(page: Page, check: () => Promise<boolean>) {
  const notices: Notices = [];
  const links = page.locator('form.dps a[id^="apply-dps-full-text-link"]');
  const selects = page.locator(dps);
  if ((await links.count()) !== 2 || (await selects.count()) !== 2) throw Error('notices');
  for (let i = 0; i < 2; i++) {
    const link = links.nth(i);
    if (!(await check()) || (await link.getAttribute('href')) !== '#apply-dps-full-text')
      throw Error('notice');
    const prompt = (await link.innerText()).trim();
    const options = await selects
      .nth(i)
      .evaluate((e) =>
        [...(e as HTMLSelectElement).options]
          .slice(1)
          .map((o) => [o.value, o.text.trim().replaceAll('’', "'")]),
      );
    const expected = [['true', "J'accepte"]];
    if (i) expected.push(['false', "Je n'accepte pas"]);
    if (
      !(i === 0 ? /données personnelles/i : /nouvelles offres d.emploi/i).test(prompt) ||
      JSON.stringify(options) !== JSON.stringify(expected)
    )
      throw Error('choices');
    await link.click({ timeout: 3000 });
    const modal = page.locator('.lumesse-dps-modal:visible');
    const body = modal.locator('.modal-body');
    await body.waitFor({ timeout: 4000 });
    const text = (await body.innerText()).trim();
    if (text.length < 80 || text.length > 80000 || !(await check())) throw Error('text');
    notices.push({ prompt, text });
    await modal.locator('button.ui-dialog-titlebar-close').click({ timeout: 2500 });
    await modal.waitFor({ state: 'hidden', timeout: 2500 });
  }
  return { notices, digest: hash(JSON.stringify(notices)) };
}
// Fresh context. Read the notices without entering any candidate information.
export async function preview(url: string) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(4500);
    await page.context().route('**/*', (r) => {
      const request = r.request();
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ||
        (request.isNavigationRequest() && !bpceRoute(request.url(), url))
      )
        return r.abort();
      return r.continue();
    });
    const check = async () => bpceRoute(page.url(), url) && !(await page.locator(challenge).count());
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 16000 });
    if (!response?.ok() || !(await check())) throw Error('preview');
    await page.locator(dps).nth(1).waitFor({ timeout: 12000 });
    return await readNotices(page, check);
  } finally {
    await browser.close();
  }
}
let loading = false;
export function installNotices(app: Express) {
  app.post('/api/bpce/notices', async (req, res) => {
    const data = z
      .object({ revision: z.string(), ids: z.array(z.string().uuid()).min(1).max(2000) })
      .safeParse(req.body);
    const saved = workspace();
    if (loading || !data.success || !saved || saved.revision !== data.data.revision)
      return void res.status(409).json({ error: 'Sélection modifiée ou lecture déjà en cours.' });
    const ids = new Set(data.data.ids);
    const jobs: Application[] = saved.applications.filter((a: Application) => ids.has(a.id));
    if (
      jobs.length !== ids.size ||
      jobs.some(
        (a) =>
          a.status !== 'ready' || a.sentAt || !bpceForm(a.offerUrl) || !verifiedBPCE(a.offerUrl, a.reference),
      )
    )
      return void res.sendStatus(409);
    loading = true;
    try {
      const result = await preview(jobs[0].offerUrl);
      for (const [k, v] of previewed) if (v.end <= Date.now()) previewed.delete(k);
      const requestId = randomUUID();
      previewed.set(requestId, {
        end: Date.now() + 1800000,
        revision: saved.revision,
        digest: result.digest,
        ids,
      });
      res.json({ ...result, requestId });
    } catch {
      res
        .status(422)
        .json({ error: 'Impossible de lire les deux notices BPCE. Réessaie ou choisis le préremplissage.' });
    } finally {
      loading = false;
    }
  });
}
