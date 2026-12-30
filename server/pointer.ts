import type { Locator, Page } from 'playwright-core';
import { z } from 'zod';
import { accents, isClick, type Action } from '../shared/live.js';
import type { Tracker } from './live.js';

const coordinate = z.number().int().min(0).max(1000);
const rect = z.tuple([coordinate, coordinate, coordinate, coordinate]);
const geometry = z.object({ target: rect.optional(), controls: z.array(rect).max(24) });

// The marker never takes focus or receives pointer events. Keep it outside the
// body and form so it cannot change the form signature used by the navigator.
const marker = 'data-candidatureflow-pointer';
export async function clearPointer(page: Page) {
  await page
    .evaluate((attr) => document.querySelector('html > div[' + attr + ']')?.remove(), marker)
    .catch(() => {});
}
export async function point(live: Tracker | undefined, locator: Locator, action: Action, field?: string) {
  if (!live) return () => {};
  const raw = await locator
    .evaluate(
      (element, { accent, marker, click }) => {
        const [target, ...others] = [
          element,
          ...(element.closest('form')?.querySelectorAll('input:not([type=hidden]),textarea,select,button') ||
            []),
        ].map((el) => {
          for (const node of [el, ...(el instanceof HTMLInputElement ? el.labels || [] : [])]) {
            const rect = node.getBoundingClientRect();
            if (rect.width > 1 && rect.height > 1 && getComputedStyle(node).visibility !== 'hidden')
              return rect;
          }
        });
        const controls = others.filter((r): r is DOMRect => !!r).slice(0, 24);
        const all = target ? [target, ...controls] : controls;
        const left = Math.min(...all.map((r) => r.left)),
          top = Math.min(...all.map((r) => r.top));
        const width = Math.max(...all.map((r) => r.right)) - left,
          height = Math.max(...all.map((r) => r.bottom)) - top;
        const [focus, ...boxes] = [target, ...controls].map(
          (r) =>
            r &&
            [(r.left - left) / width, (r.top - top) / height, r.width / width, r.height / height].map((n) =>
              Math.round(n * 1000),
            ),
        );
        const layout = { target: focus, controls: boxes };
        let cursor = document.querySelector<HTMLDivElement>('html > div[' + marker + ']');
        if (!target) {
          cursor?.remove();
          return layout;
        }
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.setAttribute(marker, '');
          cursor.setAttribute('aria-hidden', 'true');
          cursor.inert = true;
          cursor.style.cssText =
            'all:initial;pointer-events:none;position:absolute;z-index:2147483647;width:0;height:0;left:0;top:0;';
          const shadow = cursor.attachShadow({ mode: 'closed' });
          const arrow = document.createElement('span');
          arrow.style.cssText =
            'display:block;width:20px;height:24px;clip-path:polygon(0 0,100% 59%,54% 60%,28% 100%);background:' +
            accent;
          shadow.append(arrow);
          document.documentElement.append(cursor);
        }
        const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
        cursor.style.transition = animate ? 'transform 140ms ease-out' : 'none';
        cursor.style.transform =
          'translate(' +
          (scrollX + target.left + target.width / 2) +
          'px,' +
          (scrollY + target.top + target.height / 2) +
          'px)';
        if (click && animate) {
          element.addEventListener(
            'click',
            () => {
              cursor?.animate(
                [{ boxShadow: '0 0 0 3px ' + accent }, { boxShadow: '0 0 0 22px transparent' }],
                { duration: 420 },
              );
            },
            { once: true, signal: AbortSignal.timeout(3500) },
          );
        }
        return layout;
      },
      { accent: accents[live.slot], marker, click: isClick(action) },
      { timeout: 800 },
    )
    .catch(() => undefined);
  return live.action(action, field, geometry.safeParse(raw).data);
}
