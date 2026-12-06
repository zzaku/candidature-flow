import { useState } from 'react';
import type { Application, CandidateProfile } from './types';
type Job = Pick<Application, 'company' | 'position' | 'offerUrl' | 'description'> & {
  city: string;
  contract: string;
};
export function Search({
  profile,
  add,
  items,
}: {
  profile: CandidateProfile;
  add: (job: Job) => void;
  items: Application[];
}) {
  const [jobs, setJobs] = useState<Job[]>([]),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [query, setQuery] = useState('');
  const [advice, setAdvice] = useState<Record<string, string>>({});
  async function load(q: string, n: number) {
    setBusy(true);
    setNotice('');
    setJobs([]);
    setTotal(0);
    try {
      const r = await fetch('/api/jobs?' + q + '&page=' + n);
      if (!r.ok) throw Error();
      const data = await r.json();
      setJobs(data.jobs);
      setPage(n);
      setTotal(data.total);
      setQuery(q);
      setNotice(data.total + ' offre(s) trouvée(s)');
    } catch {
      setNotice('Source inaccessible. Vérifie l’identifiant du site carrière.');
    } finally {
      setBusy(false);
    }
  }
  async function analyse(j: Job) {
    setBusy(true);
    try {
      const r = await fetch('/api/advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidate: profile, application: { ...j, kind: 'offer' } }),
      });
      const data = await r.json();
      setAdvice({ ...advice, [j.offerUrl]: data.result || data.error });
    } catch {
      setNotice('Analyse indisponible.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel discovery">
      <h1>Recherche d’offres</h1>
      <p>
        Indique l’identifiant public de l’entreprise sur son site carrière. Pour SmartRecruiters, les 100
        premières offres sont consultées.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(
            new URLSearchParams(
              new FormData(e.currentTarget) as unknown as Record<string, string>,
            ).toString(),
            1,
          );
        }}
      >
        <label>
          Source
          <select name="source">
            <option value="lever">Lever</option>
            <option value="greenhouse">Greenhouse</option>
            <option value="smart">SmartRecruiters</option>
          </select>
        </label>
        <label>
          Identifiant entreprise
          <input required name="board" pattern="[a-zA-Z0-9_\-]+" placeholder="ex. stripe" />
        </label>
        <label>
          Mots-clés
          <input name="q" />
        </label>
        <label>
          Lieu
          <input name="city" />
        </label>
        <label>
          Contrat
          <input name="contract" />
        </label>
        <button disabled={busy} className="button button-primary">
          Rechercher
        </button>
      </form>
      <p role="status">{busy ? 'Chargement…' : notice}</p>
      {jobs.map((j) => (
        <article key={j.offerUrl}>
          <h3>
            <a target="_blank" rel="noreferrer" href={j.offerUrl}>
              {j.position} ↗
            </a>
          </h3>
          <p>{[j.company, j.city, j.contract].filter(Boolean).join(' · ')}</p>
          <p>{j.description.slice(0, 230)}</p>
          <button className="button button-outline" disabled={busy} onClick={() => analyse(j)}>
            Analyser avec Claude
          </button>
          <button
            className="button button-primary"
            disabled={items.some((i) => i.offerUrl === j.offerUrl)}
            onClick={() => add(j)}
          >
            Ajouter au suivi
          </button>
          <p style={{ whiteSpace: 'pre-wrap' }}>{advice[j.offerUrl]}</p>
        </article>
      ))}
      {page > 1 && (
        <button disabled={busy} onClick={() => load(query, page - 1)}>
          Précédent
        </button>
      )}
      {page * 10 < total && (
        <button disabled={busy} onClick={() => load(query, page + 1)}>
          Suivant
        </button>
      )}
    </section>
  );
}
