import { posting } from '../shared/posting.js';

// Never persist a decision. A new lot, another company, changed wording or a
// different notice link requires a fresh decision in the employer's own UI.
const choices = new Set<string>();
export function batchChoices(campaign: string, company: string, url: string) {
  const match = posting(url)?.api.match(
    /^https:\/\/api\.smartrecruiters\.com\/v1\/companies\/([\w-]+)\/postings\//,
  );
  if (!match || !campaign || !company) return;
  const key = (digest: string) => JSON.stringify([campaign, company, match[1], digest]);
  return (digest: string, remember = false) => {
    if (!/^[a-f0-9]{64}$/.test(digest)) return false;
    const id = key(digest);
    if (remember && !choices.has(id)) {
      choices.add(id);
      setTimeout(() => choices.delete(id), 30 * 60_000).unref();
    }
    return choices.has(id);
  };
}
export function manualField(reason?: string) {
  switch (reason) {
    case 'smart_consent':
      return 'privacy';
    case 'smart_city':
      return 'city';
    case 'smart_phone':
      return 'phone';
    case 'smart_choice':
      return 'choice';
    default:
      return 'required';
  }
}
