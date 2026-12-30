import { towns } from './communes.js';
export const departments: Record<string, string> = {
  '75': 'Paris',
  '77': 'Seine-et-Marne',
  '78': 'Yvelines',
  '91': 'Essonne',
  '92': 'Hauts-de-Seine',
  '93': 'Seine-Saint-Denis',
  '94': 'Val-de-Marne',
  '95': 'Val-d’Oise',
};
const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const codes = new Map<string, string>();
for (const [code, names] of Object.entries(towns)) {
  for (const name of [...names, departments[code]]) {
    const key = clean(name);
    codes.set(key, codes.has(key) && codes.get(key) !== code ? 'idf' : code);
  }
}
export function department(city: string) {
  const s = clean(city);
  const code = s.match(/\b(75|77|78|91|92|93|94|95)(?:\d{3})?\b/)?.[1];
  if (code) return code;
  for (const part of city.split(/[,;/|()]/)) {
    const name = clean(part).replace(/^(?:france |fr )| (?:france|fr)$/g, '');
    if (/^paris(?: \d{1,2}(?:e|eme|er)?| centre| or remote from france)?$/.test(name)) return '75';
    if (name === 'la defense' || name === 'paris la defense') return '92';
    const found = codes.get(name);
    if (found) return found;
  }
  return '';
}
export function matchesZone(city: string, zone: string) {
  if (!zone) return true;
  if (zone === 'idf')
    return (
      !!department(city) || /\b(?:ile de france|idf|region parisienne|greater paris)\b/.test(clean(city))
    );
  return department(city) === zone;
}
export function matchesCity(city: string, query: string) {
  return !query.trim() || (' ' + clean(city) + ' ').includes(' ' + clean(query) + ' ');
}
