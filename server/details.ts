import { db, transaction } from './store.js';
import { posting } from '../shared/posting.js';
import { lookup } from './contact.js';
import type { Offer } from './collect.js';

export function scheduleDetails(rows: Offer[]) {
  const stmt = db.prepare("insert or ignore into details(url,state,due) values(?,'attente',?)");
  transaction(() => {
    for (const r of rows) if (posting(r.offerUrl)) stmt.run(r.offerUrl, Date.now());
  });
}
export function enrich(rows: Offer[]) {
  const query = db.prepare("select data from details where url=? and state='ok' and due>?");
  return rows.filter((r) => {
    if (!posting(r.offerUrl)) return true;
    const info = query.get(r.offerUrl, Date.now());
    if (!info) return true;
    const data = JSON.parse(String(info.data));
    if (data.closed) return false;
    if (data.text) r.description = data.text;
    return true;
  });
}
export async function fetchDetail() {
  const now = Date.now();
  const item = db
    .prepare(
      `update details set state='lecture',due=? where url=(select url from details where due<=? order by due,rowid limit 1) returning *`,
    )
    .get(now + 30000, now);
  if (!item) return;
  try {
    const result = await lookup(String(item.url), true);
    db.prepare("update details set data=?,state='ok',due=?,tries=0 where url=?").run(
      JSON.stringify({ text: result.text?.slice(0, 20000), closed: result.closed }),
      Date.now() + 86400000,
      item.url,
    );
  } catch {
    db.prepare("update details set state='erreur',due=?,tries=tries+1 where url=?").run(
      Date.now() + Math.min(86400000, 60000 * 2 ** Number(item.tries)),
      item.url,
    );
  }
}
