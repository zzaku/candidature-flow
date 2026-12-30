import type { Express } from 'express';
import { z } from 'zod';
import { plain } from './jobs.js';
import type { Options } from './discovery.js';
import type { Offer } from './collect.js';
import { cleanLink } from './public.js';

type Requester = typeof fetch;
const base = 'https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia/';
async function navitia(endpoint: string, request: Requester) {
  const key = process.env.IDFM_API_KEY;
  if (!key) throw Error();
  const response = await request(base + endpoint, {
    headers: { apikey: key },
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw Error();
  return response.json();
}
export async function transit(from: string, to: string, request: Requester = fetch) {
  const resolve = async (term: string) => {
    const places = await navitia('places?q=' + encodeURIComponent(term) + '&count=1', request);
    const place = places.places?.[0];
    const point = place?.[place.embedded_type]?.coord;
    if (!point || ![point.lon, point.lat].every((n) => Number.isFinite(Number(n)))) throw Error();
    return { coord: point.lon + ';' + point.lat, name: plain(place.name || term) };
  };
  const [origin, dest] = await Promise.all([resolve(from), resolve(to)]);
  const query = new URLSearchParams({ from: origin.coord, to: dest.coord });
  const result = await navitia('journeys?' + query, request);
  const routes =
    result.journeys?.filter(
      (j: any) => Number.isFinite(j.duration) && j.sections?.some((s: any) => s.type === 'public_transport'),
    ) || [];
  if (!routes.length) throw Error();
  return {
    from: origin.name,
    to: dest.name,
    minutes: Math.ceil(routes[0].duration / 60),
    transfers: routes[0].nb_transfers,
  };
}
const ft = 'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search';
export async function franceTravail(f: Options, request: Requester = fetch) {
  const key = 'france:api',
    rows: Offer[] = [];
  const { FRANCE_TRAVAIL_CLIENT_ID: client_id, FRANCE_TRAVAIL_CLIENT_SECRET: client_secret } = process.env;
  if (!client_id || !client_secret)
    return {
      key,
      rows,
      status: { state: 'indisponible', error: 'Accès France Travail à configurer', retry: 0 },
    };
  try {
    const auth = await request(
      'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(7000),
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id,
          client_secret,
          scope: 'api_offresdemploiv2 o2dsoffre',
        }),
      },
    );
    if (!auth.ok) throw Error();
    const token = (await auth.json()).access_token;
    if (!token) throw Error();
    const seen = new Set<string>(),
      until = Date.now() + 25000;
    for (let start = 0; start < 3150 && Date.now() < until;) {
      const q = new URLSearchParams({ range: start + '-' + (start + 149) });
      if (f.q) q.set('motsCles', f.q);
      if (f.zone === 'idf') q.set('region', '11');
      else if (f.zone) q.set('departement', f.zone);
      const response = await request(ft + '?' + q, {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw Error();
      const batch = response.status === 204 ? [] : (await response.json()).resultats;
      if (!Array.isArray(batch)) throw Error();
      const count = seen.size;
      for (const j of batch) {
        if (!j.id || !j.intitule || seen.has(j.id)) continue;
        seen.add(j.id);
        rows.push({
          source: 'france',
          board: 'api',
          reference: String(j.id),
          position: plain(j.intitule),
          company: plain(j.entreprise?.nom) || 'Employeur confidentiel',
          city: plain(j.lieuTravail?.libelle),
          lat: Number(j.lieuTravail?.latitude) || undefined,
          lon: Number(j.lieuTravail?.longitude) || undefined,
          contract: plain(j.typeContratLibelle || j.typeContrat),
          description: plain(j.description).slice(0, 16000),
          published: j.dateCreation,
          offerUrl:
            cleanLink(j.origineOffre?.urlOrigine) ||
            'https://candidat.francetravail.fr/offres/recherche/detail/' + encodeURIComponent(j.id),
          manual: true,
        });
      }
      start += batch.length;
      const total = Number(response.headers.get('content-range')?.split('/')[1]);
      if (!batch.length || start >= total || (!Number.isFinite(total) && batch.length < 150))
        return { key, rows, status: { state: 'complet', error: '', retry: 0 } };
      if (seen.size === count) break;
    }
  } catch {}
  return {
    key,
    rows,
    status: {
      state: 'partiel',
      error: rows.length ? 'Limite de consultation ou interruption' : 'Vérifie ton accès France Travail',
      retry: 0,
    },
  };
}
export function installProviders(app: Express) {
  app.get('/api/providers', (_, res) =>
    res.json({
      transit: !!process.env.IDFM_API_KEY,
      france: !!(process.env.FRANCE_TRAVAIL_CLIENT_ID && process.env.FRANCE_TRAVAIL_CLIENT_SECRET),
    }),
  );
  app.post('/api/transit', async (req, res) => {
    const input = z
      .object({ from: z.string().trim().min(2).max(130), to: z.string().trim().min(2).max(180) })
      .safeParse(req.body);
    if (!input.success) return void res.sendStatus(400);
    try {
      res.json(await transit(input.data.from, input.data.to));
    } catch {
      res
        .status(422)
        .json({ error: 'Itinéraire indisponible. Vérifie les villes et la clé Île-de-France Mobilités.' });
    }
  });
}
