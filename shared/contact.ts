import { z } from 'zod';
export function validEmail(value: string) {
  return z.string().email().safeParse(value.trim()).success;
}
export function refused(text: string) {
  const t = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
  return /(?:ne |n’|n').{0,55}(?:pas|plus|aucun).{0,65}(?:cv|candidatur|mail|envoy)|(?:aucun|refus|pas de).{0,40}(?:cv|candidatur|mail)|(?:uniquement|seulement|exclusivement|only).{0,45}(?:site|ligne|formulaire|portal|online)|(?:en ligne|formulaire|online|website|portal).{0,18}(?:only|uniquement|exclusivement)|do not (?:send|email|apply)|no (?:emails|applications)/.test(
    t,
  );
}
export function recruitmentEmail(text: string) {
  if (refused(text)) return '';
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
      )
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
