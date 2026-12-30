import type { Application, CandidateProfile } from '../src/types.js';
export const folded = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');
export function letterIssue(a: Pick<Application, 'company' | 'position' | 'letter'>) {
  const text = folded(a.letter);
  if (!text || /\[(?:nom|poste|entreprise|a completer)|\{\{|lorem ipsum/i.test(a.letter))
    return 'Lettre à compléter';
  if (!folded(a.company) || !text.includes(folded(a.company))) return 'Entreprise absente de la lettre';
  if (a.position && !text.includes(folded(a.position))) return 'Intitulé du poste absent de la lettre';
  return '';
}
export function prioritize(skills: string[], target: string) {
  const key = folded(target);
  return [...(skills ?? [])].sort((a, b) => +key.includes(folded(b)) - +key.includes(folded(a)));
}
export function relevantProfile(p: CandidateProfile, a: Pick<Application, 'position' | 'description'>) {
  const target = a.position + ' ' + a.description;
  return { ...p, skills: prioritize(p.skills, target), tools: prioritize(p.tools, target) };
}
