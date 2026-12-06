import { Spontaneous, type Employer } from './Spontaneous';
import { towns } from '../shared/communes';
import { departments, matchesZone } from '../shared/geo';
import { useEffect, useState, type ReactNode } from 'react';
import type { Application, CandidateProfile } from './types';
const labels = { lever: 'Lever', greenhouse: 'Greenhouse', smart: 'SmartRecruiters' };
type Source = keyof typeof labels;
const all = Object.keys(labels) as Source[];
type Job = Pick<Application, 'company' | 'position' | 'offerUrl' | 'description'> & {
  city: string;
  contract: string;
  source: Source;
  matches: string[];
  local: boolean;
};
type Result = {
  cities?: string[];
  jobs: Job[];
  total: number;
  roles: string[];
  failed: string[];
  count: number;
};
export function Search({
  profile,
  add,
  items,
  cvPanel,
  prepare,
  cv,
  pending,
  aiReady,
}: {
  profile: CandidateProfile;
  add: (job: Job) => void;
  items: Application[];
  cvPanel: ReactNode;
  prepare: (rows: Employer[]) => void;
  cv: File | null;
  pending: boolean;
  aiReady: boolean;
}) {
  const [direct, setDirect] = useState(false);
  const [employers, setEmployers] = useState<Employer[] | null>(null);
  const [zone, setZone] = useState(() => (matchesZone(profile.city, 'idf') ? 'idf' : ''));
  const [available, setAvailable] = useState<string[]>([]);
  const cities =
    zone === 'idf'
      ? [...new Set(Object.values(towns).flat())].sort((a, b) => a.localeCompare(b, 'fr'))
      : (towns[zone] ?? available);
  const [sources, setSources] = useState(all),
    [contract, setContract] = useState(''),
    [city, setCity] = useState(''),
    [q, setQ] = useState(''),
    [custom, setCustom] = useState('');
  const [ai, setAi] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [page, setPage] = useState(1);
  const [result, setResult] = useState<Result | null>(null),
    [advice, setAdvice] = useState<Record<string, string>>({});
  const [document, setDocument] = useState<{ file: File; text: string } | null>(null);
  const reading = cv && document?.file !== cv;
  const text = cv && document?.file === cv ? document.text : '';
  const background = [
    profile.headline,
    profile.skills.join(' '),
    profile.tools.join(' '),
    profile.experience,
    profile.summary,
    text,
  ]
    .join(' ')
    .trim()
    .slice(0, 20000);
  useEffect(() => {
    let active = true;
    setResult(null);
    setEmployers(null);
    setNotice('');
    setAi(false);
    if (cv)
      import('./lib/pdfText')
        .then((m) => m.pdfText(cv))
        .catch(() => '')
        .then((value) => {
          if (active) setDocument({ file: cv, text: value });
        });
    else setDocument(null);
    return () => {
      active = false;
    };
  }, [cv]);
  async function load(n: number) {
    setBusy(true);
    setNotice('');
    setResult(null);
    setEmployers(null);
    try {
      if (direct) {
        const r = await fetch('/api/spontaneous', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ zone, city, q, profile: background, near: profile.city }),
        });
        if (!r.ok) throw Error();
        setEmployers(await r.json());
        return;
      }
      const r = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(75000),
        body: JSON.stringify({
          sources,
          contract,
          city,
          zone,
          q,
          custom: sources.length === 1 ? custom : '',
          profile: background,
          near: profile.city,
          ai,
          page: n,
        }),
      });
      if (!r.ok) throw Error();
      const data: Result = await r.json();
      if (data.failed.length === data.count) throw Error();
      setResult(data);
      setAvailable(data.cities ?? []);
      setPage(n);
    } catch {
      setNotice('Recherche indisponible. Réessaie ou sélectionne une autre source.');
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
        body: JSON.stringify({
          candidate: {
            ...profile,
            name: profile.name || 'Candidat',
            experience: [profile.experience, text].join(' ').slice(0, 7000),
          },
          application: { ...j, kind: 'offer' },
        }),
      });
      const data = await r.json();
      setAdvice({ ...advice, [j.offerUrl]: data.result || data.error });
    } catch {
      setNotice('Analyse indisponible.');
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setSources(all);
    setContract('');
    setQ('');
    setCity('');
    setZone('');
    setCustom('');
    setResult(null);
    setEmployers(null);
    setNotice('');
  }
  return (
    <div className="job-search">
      <div className="eyebrow">RECHERCHE D’OFFRES</div>
      <h1>Trouver un emploi</h1>
      <div className="search-mode">
        {['Offres d’emploi', 'Candidatures spontanées'].map((label, i) => (
          <button
            key={label}
            disabled={busy}
            aria-pressed={direct === !!i}
            onClick={() => {
              setDirect(!!i);
              setEmployers(null);
              setResult(null);
              setNotice('');
              setQ('');
              setContract('');
              setCustom('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {cvPanel}
      <section className="panel finder">
        <h2>
          {direct
            ? 'Entreprises qui acceptent les candidatures par e-mail'
            : reading
              ? 'Lecture du CV…'
              : background
                ? 'Les offres qui te correspondent'
                : 'Explorer les offres'}
        </h2>
        <p>
          {cv && !reading && !text
            ? 'Ce PDF ne contient pas de texte lisible. Utilise « Compléter avec mon CV et Claude » dans Mon profil pour un CV scanné. '
            : ''}
          {background
            ? 'Les métiers et compétences de ton ' +
              (text ? 'CV' : 'profil') +
              ' guident le classement. ' +
              (profile.city ? 'Priorité à ' + profile.city + '.' : '')
            : 'Tu peux commencer sans rien remplir. Ajoute ton CV pour personnaliser le classement.'}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load(1);
          }}
          onChange={() => {
            setResult(null);
            setEmployers(null);
            setNotice('');
          }}
        >
          <fieldset disabled={busy}>
            {direct ? (
              <p className="scope">
                Adresses publiées par les employeurs · 6 contacts de référence et recherche sur les trois
                portails
              </p>
            ) : (
              <>
                <legend>Sources</legend>
                <div className="choices">
                  <button
                    type="button"
                    aria-pressed={sources.length === all.length}
                    onClick={() => {
                      setSources(all);
                      setCustom('');
                      setResult(null);
                      setEmployers(null);
                    }}
                  >
                    Toutes
                  </button>
                  {all.map((s) => (
                    <label key={s}>
                      <input
                        type="checkbox"
                        checked={sources.includes(s)}
                        onChange={() => {
                          setCustom('');
                          setSources(sources.includes(s) ? sources.filter((x) => x !== s) : [...sources, s]);
                        }}
                      />
                      {labels[s]}
                    </label>
                  ))}
                </div>
                <p className="scope">
                  {sources.length === 0
                    ? 'Sélectionne au moins une source.'
                    : 'Sélection de sites employeurs · Tous les contrats par défaut'}
                </p>
              </>
            )}
            <div className="refine location-choice">
              <label>
                Zone de recherche
                <select
                  value={zone}
                  onChange={(e) => {
                    setZone(e.target.value);
                    setCity('');
                  }}
                >
                  <option value="">Toutes les zones</option>
                  <option value="idf">Île-de-France</option>
                  <optgroup label="Départements franciliens">
                    {Object.entries(departments).map(([code, name]) => (
                      <option value={code} key={code}>
                        {code} · {name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              <label>
                Ville (facultatif)
                {zone ? (
                  <select value={city} onChange={(e) => setCity(e.target.value)}>
                    <option value="">Toutes les villes</option>
                    {cities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <input
                      list="job-towns"
                      placeholder="Toutes les villes"
                      maxLength={150}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                    />
                    <datalist id="job-towns">
                      {available.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </>
                )}
              </label>
            </div>
            {!direct && aiReady && background && (
              <label className="ai-choice">
                <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />
                Affiner avec Claude
              </label>
            )}
            {!direct && ai && (
              <small>
                Le texte du CV et le parcours seront transmis à Claude pour suggérer des métiers. Un appel
                peut être facturé.
              </small>
            )}
            <details>
              <summary>
                Affiner la recherche{contract || q || custom ? ' · filtres actifs' : ' (facultatif)'}
              </summary>
              <div className="refine">
                {!direct && (
                  <label>
                    Contrat
                    <select value={contract} onChange={(e) => setContract(e.target.value)}>
                      <option value="">Tous les contrats</option>
                      {['CDI', 'CDD', 'Intérim', 'Stage', 'Alternance', 'Freelance'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Métier ou compétence
                  <input
                    maxLength={120}
                    placeholder="Ex. comptabilité"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                </label>
              </div>
              {!direct && sources.length === 1 && (
                <details>
                  <summary>Ajouter un portail précis</summary>
                  <label>
                    Code du site carrière {labels[sources[0]]}
                    <input
                      value={custom}
                      onChange={(e) => setCustom(e.target.value)}
                      pattern="[a-zA-Z0-9_\-]{1,80}"
                      placeholder="Facultatif"
                    />
                  </label>
                  <small>
                    Pour chercher uniquement sur ce portail, indique le code figurant dans son URL. Laisse
                    vide pour la sélection automatique.
                  </small>
                </details>
              )}
              <button type="button" className="button button-outline" onClick={reset}>
                Réinitialiser les filtres
              </button>
            </details>
            <button
              className="button button-primary start-search"
              disabled={!!reading || pending || (!direct && !sources.length)}
            >
              {busy
                ? 'Recherche en cours…'
                : direct
                  ? 'Trouver des employeurs avec e-mail'
                  : background
                    ? 'Trouver les offres adaptées'
                    : 'Voir les offres'}
            </button>
          </fieldset>
        </form>
        <div role="status">
          {notice}
          {result && (
            <>
              <p>
                {result.total
                  ? result.total + ' offres · ' + result.jobs.length + ' affichées'
                  : 'Aucune offre avec ces critères. Essaie sans filtre.'}
              </p>
              {result.failed.length > 0 && (
                <p>Résultats partiels. Portails indisponibles · {result.failed.join(', ')}</p>
              )}
              {!direct && ai && (
                <p>
                  {result.roles.length
                    ? 'Métiers suggérés · ' + result.roles.join(' · ')
                    : 'Claude indisponible, classement local utilisé.'}
                </p>
              )}
            </>
          )}
        </div>
        {employers && <Spontaneous rows={employers} items={items} prepare={prepare} />}
        {result?.jobs.map((j) => (
          <article key={j.offerUrl}>
            <small>
              {labels[j.source]} · {j.company}
            </small>
            <h3>
              <a href={j.offerUrl} target="_blank" rel="noreferrer">
                {j.position} ↗
              </a>
            </h3>
            <p>{[j.city, j.contract].filter(Boolean).join(' · ')}</p>
            {(j.matches.length > 0 || j.local) && (
              <div className="reason">
                {[...(j.local ? ['Proche de ta ville'] : []), ...j.matches].join(' · ')}
              </div>
            )}
            <p>{j.description.slice(0, 220)}</p>
            <button
              className="button button-primary"
              disabled={items.some((i) => i.offerUrl === j.offerUrl)}
              onClick={() => add(j)}
            >
              {items.some((i) => i.offerUrl === j.offerUrl) ? 'Déjà ajouté' : 'Ajouter au suivi'}
            </button>
            {!direct && aiReady && background && (
              <button
                className="button button-outline"
                disabled={busy}
                onClick={() => {
                  if (
                    !text ||
                    ai ||
                    confirm('Transmettre le texte du CV à Claude pour analyser cette offre ?')
                  )
                    void analyse(j);
                }}
              >
                Analyser avec Claude
              </button>
            )}
            <p style={{ whiteSpace: 'pre-wrap' }}>{advice[j.offerUrl]}</p>
          </article>
        ))}
        {result && page > 1 && (
          <button className="button button-outline" disabled={busy} onClick={() => load(page - 1)}>
            Précédent
          </button>
        )}
        {result && page * 10 < result.total && (
          <button className="button button-outline" disabled={busy} onClick={() => load(page + 1)}>
            Suivant
          </button>
        )}
      </section>
    </div>
  );
}
