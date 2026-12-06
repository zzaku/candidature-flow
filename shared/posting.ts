export function posting(link: string) {
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return;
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
