import { letterIssue } from '../shared/review.js';
import { z } from 'zod';
import type { Express } from 'express';
import { db, transaction, workspace } from './store.js';
import { bpceForm, bpceId, posting } from '../shared/posting.js';
import { verifiedBPCE } from './bpce.js';
import { lookup } from './contact.js';
import type { Application } from '../src/types.js';
import { validEmail } from '../shared/contact.js';
import { collectBoard } from './collect.js';

const configured = () =>
  (process.env.AUTHORIZED_APPLICATION_URLS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
export function allowed(url: string) {
  return (
    configured().includes(url) ||
    !!db.prepare('select 1 from permissions where url=? and expires>?').get(url, Date.now())
  );
}
export function permissions() {
  return [
    ...new Set([
      ...configured(),
      ...db
        .prepare('select url from permissions where expires>?')
        .all(Date.now())
        .map((r) => String(r.url)),
    ]),
  ].map((url) => ({ url, fixed: configured().includes(url) }));
}
const proposed = new Map<string, { url: string; until: number }>();
export function grant(urls: string[], enable: boolean) {
  const saved = new Set((workspace()?.applications || []).map((a: Application) => a.offerUrl));
  transaction(() => {
    for (const target of urls) {
      if (!enable) {
        db.prepare('delete from permissions where url=?').run(target);
        continue;
      }
      const proposal = proposed.get(target);
      if (!proposal || !saved.has(proposal.url) || proposal.until < Date.now()) throw Error('expired');
      db.prepare('insert or replace into permissions values(?,?)').run(target, Date.now() + 30 * 86400000);
    }
  });
}
export async function inspectOffer(a: Application) {
  const url = a.offerUrl,
    ref = posting(url),
    bpce = !!bpceId(url);
  const block = (reason: string) => ({
    id: a.id,
    eligible: false,
    auto: false,
    urls: [] as string[],
    reason,
  });
  if (a.status !== 'ready' || !a.letter.trim() || a.sentAt)
    return block('Lettre absente ou dossier déjà traité');
  if (letterIssue(a)) return block(letterIssue(a));
  if (a.deadline && Date.parse(a.deadline) <= Date.now()) return block('Date limite dépassée');
  if (a.kind !== 'offer' || !ref || (a.manual && !bpce)) return block('Portail à ouvrir manuellement');
  if (bpce) {
    const ad = verifiedBPCE(url, a.reference);
    if (!ad) return block('Lien BPCE à revérifier dans la recherche');
    if (ad.position !== a.position || ad.company !== a.company)
      return block('Le poste ou l’entreprise diffère du catalogue BPCE');
  }
  if (
    db
      .prepare(
        `select 1 from tasks where (application=? or identity=?) and mode!='simulation' and state in ('attente','préparation','prêt','envoi engagé','accepté SMTP','envoyé','confirmé web','confirmé manuellement','intervention','incertain','prérempli')`,
      )
      .get(a.id, ref.api)
  )
    return block('Déjà traité ou en attente de vérification');
  try {
    const info = await lookup(url, true);
    if (info.closed) return block('Offre fermée');
    const urls = new Set([url]);
    const actual = bpceForm(url);
    if (actual) urls.add(actual);
    const u = new URL(url);
    if (info.apply && posting(info.apply)?.api === ref.api && new URL(info.apply).origin === u.origin)
      urls.add(info.apply);
    if (u.hostname === 'jobs.lever.co')
      urls.add(u.origin + '/' + u.pathname.split('/')[1] + '/' + ref.id + '/apply');
    if (u.hostname === 'jobs.smartrecruiters.com' && info.uuid && /^[a-f0-9-]{32,36}$/i.test(info.uuid))
      urls.add(u.origin + '/oneclick-ui/company/' + u.pathname.split('/')[1] + '/publication/' + info.uuid);
    for (const target of urls) proposed.set(target, { url, until: Date.now() + (actual ? 1800000 : 600000) });
    return {
      id: a.id,
      eligible: true,
      auto: !bpce || !!actual,
      reason: actual
        ? 'BPCE · envoi automatique disponible après tes choix'
        : bpce
          ? 'Oracle · identification et accord dans Chrome'
          : 'Offre vérifiée',
      urls: [...urls].filter((x) => !allowed(x)),
    };
  } catch {
    return block('Disponibilité inconnue · ouverture manuelle');
  }
}
export function installAccess(app: Express) {
  app.get('/api/permissions', (_, res) => res.json(permissions()));
  app.post('/api/permissions', (req, res) => {
    const input = z
      .object({
        urls: z.array(z.string().max(2000)).min(1).max(6000),
        enable: z.boolean(),
        confirmed: z.literal(true),
      })
      .safeParse(req.body);
    if (!input.success) return void res.sendStatus(400);
    try {
      grant(input.data.urls, input.data.enable);
      res.json(permissions());
    } catch {
      res.status(409).json({ error: 'Sélection modifiée ou expirée. Vérifie les sites à nouveau.' });
    }
  });
  app.post('/api/preflight', async (req, res, next) => {
    try {
      const saved = workspace(),
        schema = z
          .object({ ids: z.array(z.string().uuid()).min(1).max(2000), revision: z.string() })
          .parse(req.body);
      if (!saved || saved.revision !== schema.revision)
        return void res.status(409).json({ error: 'Sauvegarde modifiée. Vérifie tes dossiers.' });
      const ids = new Set(schema.ids),
        apps: Application[] = saved.applications.filter((a: Application) => ids.has(a.id));
      for (const [k, v] of proposed) if (v.until < Date.now()) proposed.delete(k);
      if (apps.some((a) => bpceId(a.offerUrl) && !verifiedBPCE(a.offerUrl, a.reference)))
        await collectBoard({ source: 'bpce', board: 'bpce' }, false, true);
      const results: Awaited<ReturnType<typeof inspectOffer>>[] = [];
      let i = 0;
      await Promise.all(
        Array.from({ length: 3 }, async () => {
          while (i < apps.length) {
            const j = i++;
            results[j] = await inspectOffer(apps[j]);
          }
        }),
      );
      const missing = [
        !saved.profile?.name?.trim() && 'nom',
        !validEmail(saved.profile?.email || '') && 'adresse e-mail',
        !db.prepare('select 1 from cv').get() && 'CV PDF',
      ].filter(Boolean);
      res.json({ results, missing });
    } catch (e) {
      next(e);
    }
  });
}
