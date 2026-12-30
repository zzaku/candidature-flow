import { enrich, scheduleDetails } from './details.js';
import { db } from './store.js';
import { publicListings } from './discovery.js';
import { recruitmentEmail, validEmail, refused } from '../shared/contact.js';
import { matchesCity, matchesZone } from '../shared/geo.js';
import { z } from 'zod';

// Employer recruitment pages are linked with each entry. Restrictions are specific to each address.
const directory = [
  [
    'Ville de Louveciennes',
    'Louveciennes',
    'recrutement@mairie-louveciennes.fr',
    'https://www.louveciennes.fr/Candidature-spontan%C3%A9e/747/',
    'Services municipaux. Joindre CV et lettre de motivation.',
  ],
  [
    'Ville de Deuil-la-Barre',
    'Deuil-la-Barre',
    'recrutement@deuillabarre.fr',
    'https://www.mairie-deuillabarre.fr/viecitoyenne/la-mairie-recrute_/je-depose-ma-candidature-formulaire/',
    'Services municipaux. CV et lettre de motivation.',
  ],
  [
    'Ville de Méry-sur-Oise',
    'Méry-sur-Oise',
    'recrutement@merysuroise.fr',
    'https://www.merysuroise.fr/emploi/candidature-spontanee-pas-de-recrutement-en-alternance-prevus',
    'Services municipaux et stages. Pas de recrutement en alternance annoncé. CV et lettre.',
  ],
  [
    'Hôpital privé d’Antony',
    'Antony',
    'hpa.recrutement@ramsaysante.fr',
    'https://hopital-prive-antony.ramsaysante.fr/votre-carri%C3%A8re',
    'Établissement hospitalier. Consulter les métiers de l’hôpital avant de postuler.',
  ],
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
    'Hôpital, services administratifs et logistique. Joindre le CV et préciser le service souhaité.',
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
    'Enseignement supérieur, administration et gestion. Région parisienne, CV et lettre, préciser le domaine ou le poste dans l’objet.',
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
  exclude: z.string().max(500).optional(),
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
        f.exclude
          ?.split(/[,;|]/)
          .some((s) => s.trim() && normalize(e.company + ' ' + email).includes(normalize(s.trim()))) ||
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
  if (refused(text)) return '';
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
  const openings = targeted.filter((r) => invitation.test(r.position + ' ' + r.description));
  scheduleDetails(openings);
  for (const r of enrich(openings)) {
    const email = invitedEmail(r.position + ' ' + r.description);
    if (!email) continue;
    extra.push({
      company: r.company,
      email,
      city: r.city,
      website: r.offerUrl,
      description: 'Invitation explicite · ' + r.position.slice(0, 130),
    });
  }
  return {
    rows: spontaneous(f, [...directory, ...extra]),
    employers: new Set(targeted.map((j) => j.company)).size,
    invitations: openings.length + directory.length,
    pending: db.prepare("select count(*) n from details where state<>'ok'").get()?.n,
  };
}
