export function posting(link: string) {
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return;
    const direct = bpceId(link);
    if (direct) return { id: direct, api: 'bpce:' + direct };
    const smart = u.pathname.match(/^\/([\w-]+)\/(\d+)(?:-.*)?$/);
    if (u.hostname === 'jobs.smartrecruiters.com' && smart)
      return {
        id: smart[2],
        api: 'https://api.smartrecruiters.com/v1/companies/' + smart[1] + '/postings/' + smart[2],
      };
    const lever = u.pathname.match(/^\/([\w-]+)\/([a-f\d-]{32,36})(?:\/apply)?\/?$/i);
    if (u.hostname === 'jobs.lever.co' && lever)
      return {
        id: lever[2],
        api: 'https://api.lever.co/v0/postings/' + lever[1] + '/' + lever[2] + '?mode=json',
      };
    const gh = u.pathname.match(/^\/([\w-]+)\/jobs\/(\d+)\/?$/);
    if (['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(u.hostname) && gh)
      return { id: gh[2], api: 'https://boards-api.greenhouse.io/v1/boards/' + gh[1] + '/jobs/' + gh[2] };
  } catch {
    return;
  }
}

// BPCE publishes two direct destinations. Neither is a public JSON API.
export function bpceId(link: string) {
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash) return;
    if (
      u.hostname === 'emea3.recruitmentplatform.com' &&
      u.pathname === '/apply-app/pages/application-form' &&
      [...u.searchParams.keys()].every((k) => ['jobId', 'langCode'].includes(k)) &&
      u.searchParams.getAll('jobId').length === 1 &&
      /^[\w-]{4,100}$/.test(u.searchParams.get('jobId') || '')
    )
      return 'platform:' + u.searchParams.get('jobId');
    const oracle = u.pathname.match(
      /^\/hcmUI\/CandidateExperience\/fr\/sites\/CX\/job\/((?:WORKDAY_(?:PVR|JR))?\d+)\/apply\/email\/?$/,
    );
    if (
      oracle &&
      u.hostname === 'ekez.fa.em2.oraclecloud.com' &&
      [...u.searchParams.keys()].every((k) => ['utm_medium', 'utm_source'].includes(k))
    )
      return 'oracle:' + oracle[1];
  } catch {}
}

// Explicit second destination, never a wildcard for the vendor's other customers.
export function bpceForm(link: string) {
  if (!bpceId(link)?.startsWith('platform:')) return;
  return 'https://bpce.recruitmentplatform.com/application/apply.html' + new URL(link).search;
}
