import { z } from 'zod';
import type { Express } from 'express';

const filter = z.object({
  rome: z.string().regex(/^[A-Z][0-9]{4}$/),
  commune: z.string().regex(/^(?:[0-9]{2}|2[AB])[0-9]{3}$/),
});
export async function prospects(input: unknown) {
  const { rome, commune } = filter.parse(input);
  const pattern = process.env.LBB_SEARCH_URL,
    token = process.env.LBB_TOKEN;
  if (!token || !pattern?.includes('{rome}') || !pattern.includes('{commune}'))
    return { reason: 'La Bonne Boîte nécessite une habilitation et un accès configuré.', companies: [] };
  const url = new URL(pattern.replace('{rome}', rome).replace('{commune}', commune));
  if (
    url.origin !== 'https://api.francetravail.io' ||
    url.username ||
    url.password ||
    !url.pathname.toLowerCase().includes('labonneboite')
  )
    throw Error();
  const r = await fetch(url, {
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error();
  const data = await r.json();
  const rows = data.entreprises ?? data.companies ?? data.resultats ?? data;
  if (!Array.isArray(rows)) throw Error();
  const names = rows
    .map((row) => row.raisonSociale || row.nom || row.name || row.enseigne)
    .filter((s): s is string => typeof s === 'string' && s.length < 180);
  return { companies: [...new Set(names)].slice(0, 200) };
}
export function installEmployers(app: Express) {
  app.post('/api/prospects', async (req, res) => {
    try {
      res.json(await prospects(req.body));
    } catch {
      res.status(422).json({ error: 'Vérifie les codes ROME et commune et l’accès La Bonne Boîte.' });
    }
  });
}
