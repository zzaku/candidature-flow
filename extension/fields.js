globalThis.classifyFlowField = function classifyFlowField(attributes, type) {
  const parts = attributes.filter(Boolean).map((s) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[_-]/g, ' ')
      .trim(),
  );
  const text = parts.join(' ');
  if (
    ['password', 'checkbox', 'radio'].includes(type) ||
    /consent|agree|accept|captcha|pronoun|pronom|marital|ethnic|racial|religio|social.security|iban|birth|naissance|referral|work.permit|sponsor|manager|emergency|tiers|recommand|emergency.contact|guardian|conjoint|relative|health|veteran|sexual|salaire|salary|visa|autorisation|eligib|nationalit|genre|gender|diplom|qualification|refer|emergency|urgence|supervisor|manager|recruiter|employeur|newsletter|password|mot de passe|handicap|engagement|previous|ancien|current.company|right to work/.test(
      text,
    )
  )
    return 'sensitive';
  if (type === 'file') {
    const cv = /resume|curriculum|\bcv\b/.test(text),
      cover = /cover|motivation/.test(text);
    return cv === cover ? 'unknown' : cv ? 'cv' : 'cover';
  }
  if (!['text', 'email', 'tel', 'textarea', 'select-one', 'url'].includes(type)) return 'unknown';
  if (/linkedin|portfolio|github|twitter|personal website/.test(text)) return 'optional';
  if (
    type === 'textarea' &&
    /cover.?letter|lettre de motivation|lettre de candidature|message to (the )?hiring|message pour le recruteur|message a l.equipe de recrutement|message au recruteur|message a l.equipe qui recrute|message to hiring team|lettre de presentation|motivation letter/.test(
      text,
    )
  )
    return 'letter';
  const fields = new Set();
  for (const part of parts) {
    if (/first.?name|given.?name|prenom/.test(part)) fields.add('first');
    else if (/last.?name|family.?name|surname|nom de famille|^nom[ *:]*$/.test(part)) fields.add('last');
    else if (/full.?name|your.?name|nom complet|candidate.?name/.test(part) || part === 'name')
      fields.add('name');
    else if (/e.?mail|courriel/.test(part)) fields.add('email');
    else if (/telephone|phone|mobile|\btel\b/.test(part)) fields.add('phone');
    else if (
      /\bcity\b|\bville\b|localite|address level2|^current location$|^lieu de residence$|^ville de residence$/.test(
        part,
      )
    )
      fields.add('city');
  }
  if (fields.size > 1) fields.delete('name');
  return fields.size === 1 ? [...fields][0] : 'unknown';
};
