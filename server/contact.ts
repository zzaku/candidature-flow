import { recruitmentEmail } from '../shared/contact.js';
import { verifiedBPCE } from './bpce.js';
import { posting, bpceId } from '../shared/posting.js';
const cache = new Map<
  string,
  {
    until: number;
    value: Promise<{ email: string; apply: string; closed: boolean; uuid?: string; text?: string }>;
  }
>();
export async function lookup(link: string, fresh = false) {
  const ref = posting(link);
  if (!ref) return { email: '', apply: '', closed: false };
  if (bpceId(link)) {
    if (!verifiedBPCE(link)) throw Error('unverified');
    return { email: '', apply: link, closed: false };
  }
  const hit = cache.get(ref.api);
  if (!fresh && hit && hit.until > Date.now()) return hit.value;
  const value = (async () => {
    const r = await fetch(ref.api, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (r.status === 404 || r.status === 410) return { email: '', apply: '', closed: true };
    if (!r.ok) throw Error();
    const data = await r.json();
    if (String(data.id) !== ref.id) throw Error();
    const sections = Object.values(data.jobAd?.sections ?? {}).map((s) => (s as { text: string }).text);
    const text = [...sections, data.descriptionPlain, data.additionalPlain, data.content]
      .filter(Boolean)
      .join('\n')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ');
    const apply = posting(data.applyUrl)?.api === ref.api ? String(data.applyUrl) : '';
    return { text, email: recruitmentEmail(text), apply, closed: data.active === false, uuid: data.uuid };
  })();
  if (cache.size > 500) cache.clear();
  cache.set(ref.api, { until: Date.now() + 600000, value });
  try {
    return await value;
  } catch (e) {
    cache.delete(ref.api);
    throw e;
  }
}
