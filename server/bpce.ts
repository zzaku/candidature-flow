import { db, hash } from './store.js';
import { bpceId } from '../shared/posting.js';
import type { Offer } from './collect.js';
export function verifiedBPCE(url: string, reference?: string) {
  if (!bpceId(url)) return;
  const query = reference ? 'l.ref=?' : "json_extract(l.data,'$.offerUrl')=?";
  const row = db
    .prepare(
      `select l.data from listings l join syncs s on s.key=l.key and s.cycle=l.cycle
 where l.key='bpce:bpce' and s.state='complet' and s.updated>? and ${query}`,
    )
    .get(Date.now() - 86400000, reference ? hash(reference + '|' + url) : url);
  if (!row) return;
  const ad = JSON.parse(String(row.data)) as Offer & { applyUrl?: string };
  if (
    ad.source === 'bpce' &&
    ad.applyUrl === url &&
    ad.offerUrl === url &&
    !ad.archive &&
    !ad.expired &&
    (!reference || ad.reference === reference) &&
    (!ad.deadline || Date.parse(ad.deadline) > Date.now())
  )
    return ad;
}
