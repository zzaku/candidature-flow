import { fieldDescriptor, fieldResolver } from './fieldHelp.js';
import { manualField } from './smartChoices.js';
import type { Page } from 'playwright-core';
import type { Layout } from '../shared/live.js';
import type { Packet, Outcome } from './web.js';
import { hash } from './store.js';
import '../extension/oneclick.js';

type Op = {
  reason?: string;
  wait?: boolean;
  action?: 'fill' | 'upload' | 'submit' | 'identify' | 'manual' | 'remember' | 'next';
  descriptor?: unknown;
  notice?: string;
  timeout?: string;
  field?: string;
  layout?: Layout;
  ok?: boolean;
};
type Command = {
  url: string;
  available: string[];
  command: 'inspect' | 'perform';
  packet?: { value: string; digest?: string } | { ok: true; apply?: boolean } | { key: string };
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
    ...p.profile.answers,
    name: p.profile.name,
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
  const resolveField = p.resolveField ?? fieldResolver(p.profile.answers);
  let exposed = false,
    patience = 60,
    manualUntil = 0,
    finishManual: (() => void) | undefined;
  const perform = (packet: Command['packet']) => invoke({ url, available, command: 'perform', packet });
  try {
    for (let i = 0; i < 60;) {
      if (!safe() || page.url() !== url) return { reason: 'destination' };
      const op = await invoke({ url, available, command: 'inspect' });
      if (op.wait) {
        if (--patience <= 0) return { reason: op.timeout || 'smart_form' };
        await page.waitForTimeout(180);
        continue;
      }
      patience = 60;
      if (op.action === 'manual') {
        manualUntil ||= Date.now() + 60000;
        if (!auto || !p.guard || Date.now() >= manualUntil) return { reason: op.reason || 'smart_required' };
        if (op.reason === 'smart_consent' && op.notice && p.choices?.(op.notice)) {
          p.guard('fill');
          finishManual?.();
          finishManual = undefined;
          const complete = p.live?.action('select', 'privacy', op.layout);
          const result = await perform({ ok: true, apply: true });
          if (!result.ok) return { reason: result.reason || 'smart_consent' };
          complete?.();
          await page.waitForTimeout(250);
          i++;
          continue;
        }
        if (!finishManual || op.layout) {
          p.guard('manual');
          finishManual?.();
          finishManual = p.live?.action('manual', manualField(op.reason), op.layout) ?? (() => {});
        }
        await page.waitForTimeout(300);
        continue;
      }
      finishManual?.();
      finishManual = undefined;
      i++;
      if (op.reason) return { reason: op.reason, unavailable: !exposed && op.reason === 'smart_unavailable' };
      const { field, action } = op;
      if (action === 'identify') {
        const descriptor = fieldDescriptor.safeParse(op.descriptor);
        if (!descriptor.success) return { reason: 'smart_required' };
        const result = await perform({ key: await resolveField(descriptor.data) });
        if (!result.ok) return { reason: result.reason || 'conflict' };
        continue;
      }
      if (action === 'remember') {
        if (!auto || !p.guard || !op.notice) return { reason: 'smart_consent' };
        p.guard('resume');
        const result = await perform({ ok: true });
        if (!result.ok) return { reason: result.reason || 'smart_consent' };
        p.choices?.(op.notice, true);
        p.live?.action('select', 'privacy', op.layout)();
        continue;
      }
      if (action === 'next') {
        if (!p.guard || !exposed || !safe() || page.url() !== url) return { reason: 'destination' };
        p.guard('next');
        const complete = p.live?.action('next', undefined, op.layout);
        const result = await perform({ ok: true });
        if (!result.ok) return { reason: result.reason || 'smart_step' };
        complete?.();
        if (p.live) p.live.step++;
        await page.waitForTimeout(420);
        continue;
      }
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
