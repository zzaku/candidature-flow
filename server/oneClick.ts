import type { Page } from 'playwright-core';
import type { Layout } from '../shared/live.js';
import type { Packet, Outcome } from './web.js';
import { hash } from './store.js';
import '../extension/oneclick.js';

type Op = {
  reason?: string;
  wait?: boolean;
  action?: 'fill' | 'upload' | 'submit';
  field?: string;
  layout?: Layout;
  ok?: boolean;
};
type Command = {
  url: string;
  available: string[];
  command: 'inspect' | 'perform';
  packet?: { value: string; digest?: string } | { ok: true };
};
declare global {
  var createFlowOneClick: () => (data: Command) => Promise<Op>;
}

// The same inspector runs in Chrome's isolated extension world and Playwright.
// Keep the handle on this document only. Release one verified field at a time.
export async function oneClick(page: Page, p: Packet, safe: () => boolean, auto: boolean): Promise<Outcome> {
  const url = page.url();
  const names = p.profile.name.trim().split(/\s+/);
  const first = p.profile.givenName?.trim() || names[0],
    last = p.profile.familyName?.trim() || names.slice(1).join(' ');
  if (
    !first ||
    !last ||
    !!p.profile.givenName?.trim() !== !!p.profile.familyName?.trim() ||
    ![first + ' ' + last, last + ' ' + first].some((n) => n.toLowerCase() === names.join(' ').toLowerCase())
  )
    return { reason: 'conflict' };
  const values: Record<string, string | Buffer | undefined> = {
    first,
    last,
    email: p.profile.email,
    phone: p.profile.phone,
    city: p.profile.city,
    linkedin: p.profile.answers?.linkedin,
    letter: p.letter,
    cv: p.cv,
  };
  const available = Object.keys(values).filter((k) => values[k]);
  const handle = await page.evaluateHandle(globalThis.createFlowOneClick);
  const invoke = (data: Command) => handle.evaluate((op, params) => op(params), data);
  let exposed = false;
  try {
    for (let i = 0; i < 60; i++) {
      if (!safe() || page.url() !== url) return { reason: 'destination' };
      const op = await invoke({ url, available, command: 'inspect' });
      if (op.wait) {
        await page.waitForTimeout(180);
        continue;
      }
      if (op.reason) return { reason: op.reason, unavailable: !exposed && op.reason === 'smart_unavailable' };
      const { field, action } = op;
      if (action === 'submit') {
        if (!auto) return { filled: true, reason: 'review' };
        if (!p.guard || !safe() || page.url() !== url) return { reason: 'destination' };
        const receipt = page.getByText(
          /^(?:merci pour votre candidature|your application has been submitted|we have received your application)[.! ]*$/i,
        );
        if (await receipt.count()) return { reason: 'confirmation' };
        p.guard('submit');
        const complete = p.live?.action('submit', undefined, op.layout);
        try {
          const [, result] = await Promise.all([
            page.waitForResponse((r) => r.request().method() === 'POST' && r.url() === url && r.ok(), {
              timeout: 12000,
            }),
            invoke({ url, available, command: 'perform', packet: { ok: true } }),
            receipt.first().waitFor({ timeout: 12000 }),
          ]);
          complete?.();
          if (
            result.ok &&
            safe() &&
            page.url() === url &&
            (await receipt.count()) === 1 &&
            (await receipt.isVisible())
          )
            return { confirmed: true, reason: '' };
        } catch {}
        return { uncertain: true, reason: 'confirmation' };
      }
      if (!field || !action || !Object.hasOwn(values, field)) return { reason: 'smart_form' };
      const value = values[field];
      if (!value || action !== (field === 'cv' ? 'upload' : 'fill')) return { reason: 'validation' };
      const packet = Buffer.isBuffer(value)
        ? { value: value.toString('base64'), digest: hash(value) }
        : { value };
      if (!safe() || page.url() !== url) return { reason: 'destination' };
      p.guard?.(action);
      exposed = true;
      const complete = p.live?.action(action, field, op.layout);
      const result = await invoke({ url, available, command: 'perform', packet });
      if (!result.ok) return { reason: result.reason || 'validation' };
      complete?.();
      await page.waitForTimeout(action === 'upload' ? 450 : 95);
    }
    return { reason: 'smart_form' };
  } finally {
    await handle.dispose();
  }
}
