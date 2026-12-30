import type { Page } from 'playwright-core';
import { posting } from '../shared/posting.js';
import { point } from './pointer.js';
import type { Tracker } from './live.js';

// The posting number and the one-click publication UUID are different.
// Both addresses are proposed for approval. Never trust a company or ID read from a page.
export function smartForms(initial: string, uuid?: string) {
  if (!uuid || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(uuid) || !posting(initial)) return [];
  const u = new URL(initial);
  if (u.hostname !== 'jobs.smartrecruiters.com') return [];
  const company = u.pathname.split('/')[1];
  const link = u.origin + '/oneclick-ui/company/' + company + '/publication/' + uuid;
  return [link, link + '?dcr_ci=' + company];
}

export function smartFailure(status?: number) {
  if (status === 403 || status === 401) return 'smart_denied';
  if (status === 429) return 'smart_limit';
  if (status === 404 || status === 410) return 'smart_closed';
  return 'smart_unavailable';
}

const label =
  /^\s*(?:je\s+suis\s+int[ée]ress[ée](?:\(e\)|e|·e)?|i(?:['’]m| am) interested|postuler(?: maintenant)?|apply(?: now| for this job)?)\s*$/i;
export const smartEntrySelector = 'a[href*="/oneclick-ui/"],a.js-oneclick';

export async function smartEntry(
  page: Page,
  initial: string,
  uuid: string | undefined,
  permitted: (url: string) => boolean,
  check: () => Promise<boolean>,
  guard?: (phase: string) => void,
  live?: Tracker,
) {
  const links = page.locator('a[href]:visible').filter({ hasText: label });
  const entries = await links.evaluateAll((nodes) =>
    nodes.map((node) => {
      const a = node as HTMLAnchorElement;
      return {
        href: a.href,
        invalid:
          !!a.closest('form') || a.hasAttribute('download') || a.getAttribute('aria-disabled') === 'true',
        target: a.target,
      };
    }),
  );
  // Repeated mobile, desktop and sticky buttons are safe only for one identical address.
  if (!entries.length) return;
  if (entries.some((e) => e.invalid) || new Set(entries.map((e) => e.href)).size !== 1)
    return 'smart_ambiguous';
  const { href, target } = entries[0];
  if (!smartForms(initial, uuid).includes(href) || !permitted(href)) return 'smart_destination';
  const link = links.first();
  const done = await point(live, link, 'start');
  if (
    !(await check()) ||
    !permitted(href) ||
    !(await link.evaluate((a, url) => (a as HTMLAnchorElement).href === url && !a.closest('form'), href))
  )
    return 'smart_destination';
  guard?.('open');
  try {
    // Stay in the isolated page even if the employer opens a new tab.
    const response =
      target && target !== '_self'
        ? await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 15000 })
        : (
            await Promise.all([
              page.waitForResponse(
                (r) =>
                  r.request().isNavigationRequest() && r.frame() === page.mainFrame() && r.url() === href,
                { timeout: 15000 },
              ),
              link.click({ timeout: 12000 }),
            ])
          )[0];
    done();
    if (!response?.ok()) return smartFailure(response?.status());
    await page.waitForLoadState('domcontentloaded', { timeout: 10000 });
    if (page.url() !== href || !permitted(href)) return 'smart_destination';
    return 'opened';
  } catch {
    return 'smart_unavailable';
  }
}
