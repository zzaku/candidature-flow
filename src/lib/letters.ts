import { relevantProfile } from '../../shared/review.js';
import type { Application, CandidateProfile } from '../types.js';

function clean(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function pickRelevantTopics(description: string): string[] {
  const text = normalize(description);
  const topics: Array<[RegExp, string]> = [
    [
      /saisie|donnee|base de donnees|encodage|mise a jour/,
      'la saisie, la vérification et la mise à jour des informations',
    ],
    [
      /dossier|administratif|classement|archivage|document/,
      'le suivi administratif et la gestion de dossiers',
    ],
    [
      /stock|commande|preparation|reception|expedition|livraison/,
      'la réception, la préparation et le suivi des commandes',
    ],
    [
      /planning|planification|horaire|coordination|equipe/,
      'la planification et la coordination des activités',
    ],
    [
      /qualite|controle|conformite|procedure|tracabilite/,
      'le contrôle, la conformité et le respect des procédures',
    ],
    [/client|accueil|appel|telephone|relation/, 'la qualité des échanges et le suivi des demandes'],
  ];
  return topics
    .filter(([pattern]) => pattern.test(text))
    .map(([, label]) => label)
    .slice(0, 3);
}

export function createLocalLetter(profile: CandidateProfile, application: Application): string {
  const topics = pickRelevantTopics(application.description);
  profile = relevantProfile(profile, application);
  const experiences =
    profile.experience
      ?.split(/\n/)
      .map((x) => x.trim())
      .filter((x) => x.length > 35 && x.length < 280) ?? [];
  const relevant = experiences.find(
    (x) =>
      normalize(x)
        .split(/\s+/)
        .filter((w) => w.length > 5 && normalize(application.description).includes(w)).length >= 2,
  );
  return [
    'Madame, Monsieur,',
    `Je vous propose ma candidature pour ${clean(application.position) || 'un poste adapté à mon profil'} au sein de ${clean(application.company)}.`,
    topics.length ? 'Je m’intéresse particulièrement aux missions concernant ' + topics.join(', ') + '.' : '',
    profile.summary,
    relevant || '',
    profile.skills.length ? 'Mes compétences incluent ' + profile.skills.slice(0, 4).join(', ') + '.' : '',
    'Je me tiens à votre disposition pour échanger sur vos besoins et mon parcours.',
    'Cordialement,',
    profile.name,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function makeEmailSubject(application: Application): string {
  const role = clean(application.position) || 'candidature';
  return application.kind === 'spontaneous' ? `Candidature spontanée – ${role}` : `Candidature – ${role}`;
}
