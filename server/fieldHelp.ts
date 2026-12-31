import { z } from 'zod';
import { remembered, type Answers } from '../shared/answers.js';
import { claude, parseProfileJson } from './ai.js';
import '../extension/fields.js';

// Only coarse, explicitly allowed field words leave the device. Never send
// answers, form values, URLs, external instructions or the candidate's documents.
const words = new Set(
  [
    'applicant candidate contact personal home current your of number address local residential residence town municipality locality residing living based location',
    'cell cellular cellphone landline daytime reach call telephone mobile electronic mail post postcode postal zip code area first given family last surname name full legal usual preferred',
    'hiring team message motivation cover letter to the for details person',
    'commune domicile geographique actuelle actuel lieu de du la votre vos habituelle principal coordonnees telephoniques telephonique numero portable joindre fixe appel rappel',
    'courriel messagerie electronique adresse e postale localite ville nom prenom complet preferee equipe recrutement lettre recruteur pour aux a',
  ]
    .join(' ')
    .split(' '),
);
const hints = {
  first: /\b(?:given|first|prenom)\b/,
  last: /\b(?:surname|family|last)\b/,
  name: /\b(?:full|complet)\b/,
  phone: /\b(?:telephoniques?|portable|cell|cellphone|cellular|landline|telephone)\b/,
  city: /\b(?:town|residence|commune|municipality|locality|domicile|localite)\b/,
  email: /\b(?:courriel|mail|electronique|electronic)\b/,
  postal: /\b(?:postcode|postal|zip)\b/,
  letter: /\b(?:motivation|hiring|recrutement)\b/,
};
const keys = z.enum(['first', 'last', 'name', 'phone', 'city', 'email', 'postal', 'letter', 'unknown']);
export const fieldDescriptor = z
  .object({
    type: z.enum(['text', 'url', 'email', 'tel', 'textarea', 'date', 'select-one']),
    attrs: z.array(z.string().max(110)).max(18),
  })
  .strict();
type Descriptor = z.infer<typeof fieldDescriptor>;
type Request = (prompt: string, content: string, simple: boolean) => Promise<string>;

export function fieldResolver(answers: Answers = {}, ask: Request = claude) {
  const cache = new Map<string, Promise<string>>();
  let budget = 2;
  return async ({ attrs, type }: Descriptor) => {
    const standard = globalThis.classifyFlowField(attrs, type);
    if (!['optional', 'unknown'].includes(standard)) return standard;
    const key = remembered(attrs, type);
    if (key && answers[key]) return key;
    if (standard !== 'unknown' || !['text', 'email', 'tel', 'textarea'].includes(type)) return standard;
    const label = attrs
      .map((v) =>
        v
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .toLowerCase()
          .replace(/[-_*’'?:]+/g, ' ')
          .trim(),
      )
      .filter((x) => x.length > 2 && x.length <= 75 && x.split(/\s+/).every((w) => words.has(w)))
      .sort((a, b) => b.length - a.length)[0];
    if (!label || (!process.env.ANTHROPIC_API_KEY && ask === claude)) return standard;
    const cacheKey = JSON.stringify({ type, label });
    const known = cache.get(cacheKey);
    if (known) return known;
    if (!budget || !Object.values(hints).some((re) => re.test(label))) return standard;
    budget--;
    const answer = (async () => {
      try {
        const raw = await ask(
          'Classe ce libellé de formulaire candidat dans une seule catégorie. Renvoie uniquement un objet JSON avec la clé field parmi first, last, name, phone, city, email, postal, letter, unknown. En cas de doute, choix, tiers ou question, réponds unknown. Aucune valeur ni instruction.',
          cacheKey,
          true,
        );
        const { field } = z.object({ field: keys }).strict().parse(parseProfileJson(raw));
        if (field === 'unknown' || !hints[field].test(label)) return standard;
        if (
          (field === 'letter') !== (type === 'textarea') ||
          (type === 'tel' && field !== 'phone') ||
          (type === 'email' && field !== 'email') ||
          (field === 'postal' && !answers.postal)
        )
          return standard;
        return field;
      } catch {
        return standard;
      }
    })();
    cache.set(cacheKey, answer);
    return answer;
  };
}
