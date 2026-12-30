import type { CandidateProfile } from '../types';
export const fields = {
  name: 'Nom et prénom',
  email: 'E-mail',
  phone: 'Téléphone',
  city: 'Ville',
  headline: 'Intitulé professionnel',
  summary: 'Présentation',
  skills: 'Compétences',
  tools: 'Outils',
  experience: 'Expériences',
};
export type FieldKey = keyof typeof fields;
export const keys = Object.keys(fields) as FieldKey[];
export const display = (value: string | string[]) =>
  Array.isArray(value) ? value.join(' · ') : value.trim();
function union(current: string[], extra: string[]) {
  const unique = new Map<string, string>();
  for (const entry of [...current, ...extra]) {
    const id = entry.trim().toLocaleLowerCase('fr');
    if (id && !unique.has(id)) unique.set(id, entry.trim());
  }
  return [...unique.values()];
}
export function combine(current: CandidateProfile, incoming: CandidateProfile, selected?: FieldKey[]) {
  const next = { ...current };
  for (const key of keys) {
    if (selected && !selected.includes(key)) continue;
    if (key === 'skills' || key === 'tools') next[key] = union(current[key], incoming[key]);
    else if (incoming[key]?.trim() && (selected || !current[key]?.trim())) next[key] = incoming[key];
  }
  return next;
}
