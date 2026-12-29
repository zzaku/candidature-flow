import { z } from 'zod';
export const plain = (v: unknown) =>
  String(v ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
export const sources = {
  lever: (id: string) => 'https://api.lever.co/v0/postings/' + id + '?mode=json',
  greenhouse: (id: string) => 'https://boards-api.greenhouse.io/v1/boards/' + id + '/jobs?content=true',
  smart: (id: string) => 'https://api.smartrecruiters.com/v1/companies/' + id + '/postings?limit=100',
};
export const filters = z.object({
  source: z.enum(['lever', 'greenhouse', 'smart']),
  board: z.string().regex(/^[\w-]{1,80}$/),
  q: z.string().default(''),
  city: z.string().default(''),
  contract: z.string().default(''),
  page: z.coerce.number().int().positive().default(1),
});
const fold = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function search(rows: Record<string, any>[], f: z.infer<typeof filters>, size = 10) {
  const seen = new Set<string>();
  const jobs = rows
    .map((r) => ({
      reference: String(r.id || r.absolute_url || r.hostedUrl || ''),
      board: f.board,
      source: f.source,
      published: plain(r.releasedDate || r.first_published || r.createdAt || r.updated_at),
      deadline: plain(r.validThrough || r.expiresAt),
      applyUrl: plain(r.applyUrl),
      locations: [
        r.categories?.location,
        r.location?.city,
        r.location?.name,
        ...(Array.isArray(r.categories?.allLocations) ? r.categories.allLocations : []),
      ]
        .filter(Boolean)
        .map(plain),
      lat: Number(r.location?.latitude) || undefined,
      lon: Number(r.location?.longitude) || undefined,
      company: plain(r.company?.name || r.company_name || f.board),
      position: plain(r.text || r.title || r.name),
      city: plain(r.categories?.location || r.location?.city || r.location?.name),
      contract: plain(
        r.categories?.commitment ||
          r.typeOfEmployment?.label ||
          r.metadata?.find((m: any) => /contract|emploi/i.test(m.name))?.value,
      ),
      description: plain(
        [r.descriptionPlain, r.additionalPlain, r.content].filter(Boolean).join(' ') || r.department?.label,
      ).slice(0, 40000),
      offerUrl: String(
        r.hostedUrl ||
          r.absolute_url ||
          (r.id ? 'https://jobs.smartrecruiters.com/' + f.board + '/' + encodeURIComponent(r.id) : ''),
      ),
      expired: r.active === false || Date.parse(r.validThrough || r.expiresAt) <= Date.now(),
    }))
    .filter((j) => {
      const key = j.reference || j.offerUrl;
      if (
        j.expired ||
        !j.position ||
        !/^https:\/\//.test(j.offerUrl) ||
        seen.has(key) ||
        !fold(j.city).includes(fold(f.city)) ||
        !fold(j.contract).includes(fold(f.contract)) ||
        !fold(f.q)
          .split(/\s+/)
          .every((w) => fold(j.position + ' ' + j.description).includes(w))
      )
        return false;
      seen.add(key);
      return true;
    });
  return { total: jobs.length, jobs: jobs.slice((f.page - 1) * size, f.page * size) };
}
