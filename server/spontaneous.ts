import { lookup } from './contact.js';
import { publicListings } from './discovery.js';
import { recruitmentEmail, validEmail } from '../shared/contact.js';
import { matchesCity, matchesZone } from '../shared/geo.js';
import { z } from 'zod';

// Adresses fonctionnelles explicitement ouvertes aux candidatures spontanées.
// Contrôle des pages employeur le 7 décembre 2026. Ne pas réutiliser une adresse d'offre isolée.
const directory = [
  [
    'Hôpital Avicenne – AP-HP',
    'Bobigny',
    'recrutement-drh.avc@aphp.fr',
    'https://hopital-avicenne.aphp.fr/rejoignez-ghu-93',
    'Personnel administratif et technique. Joindre CV et lettre de motivation.',
  ],
  [
    'Hôpital Lariboisière – Fernand-Widal',
    'Paris',
    'recrutement.lrb@aphp.fr',
    'https://hopital-lariboisiere.aphp.fr/recrutement',
    'Hôpital, services administratifs et logistique. Préciser le service souhaité.',
  ],
  [
    'Centre hospitalier des Quatre Villes',
    'Saint-Cloud',
    'recrutement@ch4v.fr',
    'https://www.ch4v.fr/espace-professionnel/candidatures-spontanees/',
    'Emplois administratifs, techniques et psychologie. Joindre CV et lettre.',
  ],
  [
    'Cnam',
    'Île-de-France',
    'candidature-spontanee@lecnam.net',
    'https://presentation.cnam.fr/le-cnam-recrute/offres-d-emplois-1160964.kjsp',
    'Enseignement supérieur, administration et gestion. Préciser le domaine recherché en région parisienne.',
  ],
  [
    'Fondation OPEJ',
    'Île-de-France',
    'recrutement@fondation-opej.org',
    'https://www.fondation-opej.org/fr/nous-rejoindre',
    'Fondation, action sociale et accompagnement. Joindre CV et lettre de motivation.',
  ],
  [
    'Groupe Gelin',
    'Fougères',
    'recrutement@gelin.fr',
    'https://gelin.fr/rejoignez-nous/',
    'Transport routier, logistique, stockage, exploitation et planification.',
  ],
].map(([company, city, email, website, description]) => ({ company, city, email, website, description }));
export const criteria = z.object({
  zone: z.string().max(8),
  city: z.string().max(150),
  q: z.string().max(120),
  profile: z.string().max(20000),
  near: z.string().max(150),
});
const normalize = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function spontaneous(f: z.infer<typeof criteria>, entries = directory) {
  const terms = new Set(normalize(f.profile).match(/[a-z]{5,}/g) ?? []);
  const seen = new Set<string>();
  return entries
    .filter((e) => {
      const email = e.email.trim().toLowerCase();
      if (
        !validEmail(email) ||
        seen.has(email) ||
        !matchesZone(e.city, f.zone) ||
        !matchesCity(e.city, f.city) ||
        !normalize(f.q)
          .trim()
          .split(/\s+/)
          .every((t) => normalize(e.company + ' ' + e.description).includes(t))
      )
        return false;
      seen.add(email);
      return true;
    })
    .map((e) => {
      const matches = [...new Set(normalize(e.description).match(/[a-z]{5,}/g) ?? [])].filter((t) =>
        terms.has(t),
      );
      return { ...e, matches, score: matches.length + Number(!!f.near && matchesCity(f.near, e.city)) * 4 };
    })
    .sort((a, b) => b.score - a.score);
}

const invitation = /candidatures? spontan[eé]es?|unsolicited applications?|open applications?/i;
export function invitedEmail(text: string) {
  const candidates = new Set<string>();
  for (const match of text.matchAll(new RegExp(invitation, 'gi'))) {
    const start = match.index;
    const before = normalize(text.slice(Math.max(0, start - 85), start));
    if (/refus|ne .*pas|n.accept|not accept|no |aucune/.test(before)) continue;
    const segment = text.slice(start, start + 220);
    if (
      /exclusivement|uniquement via|ne pas|pas de|not accept|privacy|rgpd|dpo|confidentialit/i.test(segment)
    )
      continue;
    const email = recruitmentEmail(segment);
    if (email) candidates.add(email);
  }
  return candidates.size === 1 ? [...candidates][0] : '';
}
export async function searchEmployers(f: z.infer<typeof criteria>) {
  const rows = await publicListings();
  const extra: typeof directory = [];
  const targeted = rows.filter((r) => matchesZone(r.city, f.zone) && matchesCity(r.city, f.city));
  const openings = targeted.filter((r) => invitation.test(r.position)).slice(0, 8);
  const addresses = await Promise.allSettled(openings.map((r) => lookup(r.offerUrl)));
  for (const r of targeted) {
    const detail = addresses[openings.indexOf(r)];
    if (detail?.status === 'fulfilled' && detail.value.closed) continue;
    const email =
      invitedEmail(r.position + ' ' + r.description) ||
      (detail?.status === 'fulfilled' ? detail.value.email : '');
    if (!email) continue;
    extra.push({
      company: r.company,
      email,
      city: r.city,
      website: r.offerUrl,
      description:
        'Candidature spontanée acceptée par e-mail. Domaine indiqué sur le portail : ' +
        r.position.slice(0, 130),
    });
  }
  return spontaneous(f, [...directory, ...extra]);
}
