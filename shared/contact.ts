import { z } from 'zod';
export function validEmail(value: string) {
  return z.string().email().safeParse(value.trim()).success;
}
export function recruitmentEmail(text: string) {
  const contacts = new Set<string>();
  for (const m of text.matchAll(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi)) {
    const email = m[0].toLowerCase();
    const context =
      text
        .slice(Math.max(0, m.index - 110), m.index)
        .split(/[.!?\n]/)
        .pop() || '';
    if (
      !validEmail(email) ||
      /privacy|rgpd|dpo|accessib|accommodation|handicap|support|no.?reply|donnees|données|protection|helpdesk/i.test(
        email + ' ' + context,
      )
    )
      continue;
    if (
      /(?:envoy|adress|transmet|send|submit|apply|postul).{0,80}(?:cv|candidature|resume|application|par mail|à\s*$|to\s*$)|(?:cv|candidature|resume|applications?)\s*(?:à|to|par mail|:)/i.test(
        context,
      ) ||
      /^(recrutement|recruitment|jobs|careers|candidature[s]?)@/i.test(email)
    )
      contacts.add(email);
  }
  return contacts.size === 1 ? [...contacts][0] : '';
}
export function siteUrl(a: { offerUrl: string; website: string }) {
  for (const link of [a.offerUrl, a.website]) {
    try {
      const url = new URL(link);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {
      continue;
    }
  }
  return '';
}
