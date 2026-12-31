export const answerNames = {
  postal: 'Code postal',
  address: 'Adresse postale',
  linkedin: 'Profil LinkedIn',
  portfolio: 'Portfolio',
  github: 'Profil GitHub',
  availability: 'Date de disponibilité',
};
export type Answers = Partial<Record<keyof typeof answerNames, string>>;
export function remembered(attrs: string[], type: string): keyof Answers | '' {
  if (!['text', 'url', 'date'].includes(type)) return '';
  const parts = attrs
    .map((s) =>
      s
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/^urls\[([a-z]+)\]$/, '$1')
        .replace(/[-_*]/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  if (
    /consent|agree|accept|refus|news|visa|salary|salaire|handicap|national|gender|genre|autorisation|employeur|recruit|ancien|previous|captcha|password|contrat|adresse mail|e ?mail/.test(
      parts.join(' '),
    )
  )
    return '';
  const match = new Set<keyof Answers>();
  for (const s of parts) {
    if (/^(postal ?code|code ?postal|zip ?code|zip)$/.test(s)) match.add('postal');
    if (/^(street address|address line 1|adresse postale|adresse de domicile)$/.test(s)) match.add('address');
    for (const name of ['linkedin', 'github', 'portfolio'] as const)
      if (new RegExp('^(profil |profile |url )?' + name + '( url| profile)?$').test(s)) match.add(name);
    if (type === 'date' && /^(date de disponibilite|available from|availability date)$/.test(s))
      match.add('availability');
  }
  return match.size === 1 ? [...match][0] : '';
}
