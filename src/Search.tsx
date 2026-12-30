import { identity, boardLinks } from '../shared/identity';
import { Journey } from './Connectors';
import { RuleForm } from './Automation';
import { Connectors, Prospects } from './Connectors';
import { Spontaneous, type Employer } from './Spontaneous';
import { towns } from '../shared/communes';
import { departments, matchesZone } from '../shared/geo';
import { useEffect, useState, type ReactNode } from 'react';
import type { Application, CandidateProfile } from './types';
const labels = {
  lever: 'Lever',
  greenhouse: 'Greenhouse',
  smart: 'SmartRecruiters',
  region: 'Région Île-de-France',
  bpce: 'Groupe BPCE',
  csp: 'Choisir le service public',
  local: 'Mes imports',
  france: 'France Travail · API',
};
type Source = keyof typeof labels;
const all = Object.keys(labels) as Source[];
type Job = Pick<Application, 'company' | 'position' | 'offerUrl' | 'description'> & {
  city: string;
  contract: string;
  source: Source;
  matches: string[];
  local: boolean;
  km?: number;
  score: number;
  compatibility?: number;
  key: string;
  reference: string;
  similar: boolean;
  manual?: boolean;
  deadline?: string;
  portalOnly?: boolean;
  gaps: string[];
  points: Record<string, number>;
};
type Result = {
  snapshot?: string;
  known?: string[];
  stats?: { key: string; before: number; after: number; state: string; error: string; retry: number }[];
  excluded?: Record<string, number>;
  cities?: string[];
  jobs: Job[];
  total: number;
  roles: string[];
  failed: string[];
  count: number;
};
export function Search({
  save,
  profile,
  add,
  items,
  cvPanel,
  prepare,
  cv,
  pending,
  aiReady,
}: {
  save: () => Promise<string>;
  profile: CandidateProfile;
  add: (jobs: Job[]) => boolean;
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
  const [extra, setExtra] = useState({
    areas: '',
    exclude: '',
    expanded: true,
    remote: false,
    contracts: [] as string[],
    weights: { role: 45, skills: 20, distance: 15, contract: 10, fresh: 10 },
  });
  const [geo, setGeo] = useState({ lat: '', lon: '', radius: '' });
  const [previewCount, setPreviewCount] = useState(40),
    [amount, setAmount] = useState(100);
  const [picked, pick] = useState<string[]>([]);
  const [selected, select] = useState(false),
    [omitted, omit] = useState<string[]>([]),
    [preview, setPreview] = useState<Job[]>([]);
  const [sources, setSources] = useState(all.slice(0, 3)),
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
  const [added, remember] = useState<string[]>([]);
  function recordAdded(rows: Job[]) {
    const ids = rows.map((j) => j.key);
    remember((prev) => [...new Set([...prev, ...ids])]);
    setResult((old) => old && { ...old, known: [...new Set([...(old.known || []), ...ids])] });
    pick((keys) => keys.filter((key) => !ids.includes(key)));
    setPreview((prev) => prev.filter((j) => !ids.includes(j.key)));
  }
  const known = new Set([
    ...(result?.known || []),
    ...added,
    ...items.filter((a) => a.offerUrl).map((a) => identity(a.offerUrl)),
  ]);
  const prior = (j: Job) => known.has(j.key) || known.has(identity(j.offerUrl));
  const checked = (j: Job) => !prior(j) && (selected ? !omitted.includes(j.key) : picked.includes(j.key));
  const count = selected
    ? Math.max(0, (result?.total || 0) - new Set([...(result?.known || []), ...added, ...omitted]).size)
    : picked.filter((k) => !known.has(k)).length;
  useEffect(() => {
    if (!result?.snapshot) return;
    try {
      localStorage.setItem(
        'flow.selection',
        JSON.stringify({ snapshot: result.snapshot, selected, picked, omitted, at: Date.now() }),
      );
    } catch {}
  }, [result, selected, omitted, picked]);
  async function restoreSelection() {
    try {
      const data = JSON.parse(localStorage.getItem('flow.selection') || 'null');
      if (!data || Date.now() - data.at > 86400000) throw Error();
      const r = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...options, ai: false, page: 1, snapshot: data.snapshot }),
      });
      if (!r.ok) throw Error();
      remember([]);
      setResult(await r.json());
      setPage(1);
      select(data.selected);
      pick(data.picked || []);
      omit(data.omitted);
      setPreview([]);
      setNotice('Dernière sélection restaurée. Relance la recherche pour appliquer les filtres actuels.');
    } catch {
      setNotice('La sélection a expiré. Relance la recherche.');
    }
  }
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
  const options = {
    sources,
    contract,
    city,
    zone,
    q,
    custom: sources.length === 1 ? custom : '',
    profile: background,
    near: profile.city,
    ai,
    ...extra,
    ...(geo.lat && geo.lon && geo.radius ? { lat: +geo.lat, lon: +geo.lon, radius: +geo.radius } : {}),
  };
  async function load(n: number, fresh = false) {
    if (fresh) {
      remember([]);
      select(false);
      pick([]);
      omit([]);
      setPreview([]);
    }

    setBusy(true);
    setNotice('');
    setResult(null);
    setEmployers(null);
    try {
      if (direct) {
        const r = await fetch('/api/spontaneous', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            zone,
            city,
            q,
            profile: background,
            near: profile.city,
            exclude: extra.exclude,
          }),
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        setEmployers(data.rows || data);
        if (data.rows)
          setNotice(
            data.employers +
              ' entreprises découvertes · ' +
              data.invitations +
              ' invitations à examiner · ' +
              data.rows.length +
              ' adresses retenues · ' +
              data.pending +
              ' fiches en attente',
          );
        return;
      }
      const r = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(75000),
        body: JSON.stringify({
          ...options,
          snapshot: fresh ? undefined : result?.snapshot,
          page: n,
        }),
      });
      if (!r.ok) throw Error();
      const data: Result = await r.json();
      if (!data.count) setNotice('Aucun portail actif. Vérifie le registre.');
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
    setSources(all.slice(0, 3));
    setExtra({
      areas: '',
      exclude: '',
      expanded: true,
      remote: false,
      contracts: [],
      weights: { role: 45, skills: 20, distance: 15, contract: 10, fresh: 10 },
    });
    setGeo({ lat: '', lon: '', radius: '' });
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
            void load(1, true);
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
                Adresses publiées par les employeurs · 10 contacts de référence et recherche sur les trois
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
                  <div>
                    <strong>Contrats acceptés</strong>
                    <div className="session-actions">
                      {['CDI', 'CDD', 'Intérim', 'Stage', 'Alternance', 'Freelance'].map((c) => (
                        <label key={c}>
                          <input
                            type="checkbox"
                            checked={extra.contracts.includes(c)}
                            onChange={(e) =>
                              setExtra({
                                ...extra,
                                contracts: e.target.checked
                                  ? [...extra.contracts, c]
                                  : extra.contracts.filter((v) => v !== c),
                              })
                            }
                          />
                          {c}
                        </label>
                      ))}
                    </div>
                  </div>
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
              {!direct && (
                <>
                  <div className="refine">
                    <label>
                      Villes ou départements au choix
                      <input
                        value={extra.areas}
                        placeholder="Paris, 92, 95"
                        onChange={(e) => setExtra({ ...extra, areas: e.target.value })}
                      />
                    </label>
                    <label>
                      Termes à exclure
                      <input
                        value={extra.exclude}
                        placeholder="Séparés par une virgule"
                        onChange={(e) => setExtra({ ...extra, exclude: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="session-actions">
                    <label>
                      <input
                        type="checkbox"
                        checked={extra.expanded}
                        onChange={(e) => setExtra({ ...extra, expanded: e.target.checked })}
                      />
                      Inclure les variantes métier
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={extra.remote}
                        onChange={(e) => setExtra({ ...extra, remote: e.target.checked })}
                      />
                      Accepter le télétravail hors zone
                    </label>
                  </div>
                  <small>
                    Sépare les métiers par des virgules. Utilise des guillemets pour une expression exacte.
                  </small>
                  <details>
                    <summary>Rayon et pondération</summary>
                    <div className="refine">
                      {(['lat', 'lon', 'radius'] as const).map((k, i) => (
                        <label key={k}>
                          {['Latitude', 'Longitude', 'Rayon en km'][i]}
                          <input
                            type="number"
                            step="any"
                            value={geo[k]}
                            onChange={(e) => setGeo({ ...geo, [k]: e.target.value })}
                          />
                        </label>
                      ))}
                    </div>
                    <small>
                      Renseigne les trois valeurs. Les offres sans coordonnées sont signalées séparément.
                    </small>
                    <div className="refine">
                      {Object.entries(extra.weights).map(([k, v], i) => (
                        <label key={k}>
                          {['Métier', 'Compétences', 'Mobilité', 'Contrat', 'Récence'][i]}
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={v}
                            onChange={(e) =>
                              setExtra({ ...extra, weights: { ...extra.weights, [k]: +e.target.value } })
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                </>
              )}
              {direct && (
                <label>
                  Entreprises ou adresses à exclure
                  <input
                    value={extra.exclude}
                    placeholder="Séparées par une virgule"
                    onChange={(e) => setExtra({ ...extra, exclude: e.target.value })}
                  />
                </label>
              )}
              {!direct && sources.length === 1 && all.slice(0, 3).includes(sources[0]) && (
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
        {!direct && (
          <div className="external-search">
            <strong>Étendre ma recherche</strong>
            <div className="session-actions">
              {Object.entries(
                boardLinks(q || profile.headline, city || (zone === 'idf' ? 'Île-de-France' : profile.city)),
              ).map(([name, url]) => (
                <a target="_blank" rel="noreferrer" key={name} href={url}>
                  {name} ↗
                </a>
              ))}
            </div>
            <small>
              Recherche sur le site au clic. Garde les offres avec l’extension ou importe les liens, le CSV ou
              les alertes dans « Mes imports ». Aucune candidature envoyée ici.
            </small>
            <button
              className="button button-outline"
              onClick={() => {
                const target = window.document.querySelector<HTMLDetailsElement>('#imports');
                if (target) {
                  target.open = true;
                  target.scrollIntoView();
                }
              }}
            >
              Importer des offres
            </button>
          </div>
        )}
        {!direct && !result && localStorage.getItem('flow.selection') && (
          <button className="button button-outline" disabled={busy} onClick={restoreSelection}>
            Reprendre la dernière sélection
          </button>
        )}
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
        {result?.snapshot && (
          <>
            <details>
              <summary>Résultats par source et exclusions</summary>
              {result.stats?.map((b) => (
                <p key={b.key}>
                  {b.key} · {b.before} uniques · {b.after} retenues · {b.state} {b.error}{' '}
                  {b.retry ? 'Reprise possible le ' + new Date(b.retry).toLocaleString() : ''}
                </p>
              ))}
              {Object.entries(result.excluded || {}).map(([k, n]) => (
                <p key={k}>
                  {k} · {n}
                </p>
              ))}
            </details>
            {!!result.total && (
              <div className="session-actions">
                <label>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={(e) => {
                      select(e.target.checked);
                      pick([]);
                      omit([]);
                      setPreview([]);
                    }}
                  />{' '}
                  Sélectionner tous les résultats filtrés
                </label>
                {(selected || count > 0) && (
                  <button
                    className="button button-outline"
                    onClick={async () => {
                      try {
                        const r = await fetch('/api/snapshot/' + result.snapshot);
                        if (!r.ok) throw Error();
                        const jobs: Job[] = await r.json();
                        const chosen = jobs.filter(checked);
                        setAmount(chosen.length);
                        setPreviewCount(40);
                        setPreview(chosen);
                        if (!chosen.length) setNotice('Aucun nouveau dossier.');
                      } catch {
                        setNotice('Recherche expirée. Relance la recherche.');
                      }
                    }}
                  >
                    Aperçu ({count})
                  </button>
                )}
              </div>
            )}
            {preview.length > 0 && (
              <div>
                <div style={{ maxHeight: 240, overflow: 'auto' }}>
                  {preview.slice(0, previewCount).map((j) => (
                    <p key={j.key}>
                      {j.company} · {j.position} · {j.reference}
                    </p>
                  ))}
                </div>
                <div className="session-actions">
                  {previewCount < preview.length && (
                    <button className="button button-outline" onClick={() => setPreviewCount((n) => n + 40)}>
                      Afficher la suite de l’aperçu
                    </button>
                  )}
                  <label>
                    Nombre à ajouter parmi les {preview.length} nouveaux résultats, dans l’ordre du classement
                    <input
                      type="number"
                      min={1}
                      max={preview.length}
                      value={amount}
                      onChange={(e) => setAmount(+e.target.value)}
                    />
                  </label>
                </div>
                <button
                  className="button button-primary"
                  disabled={amount < 1 || amount > preview.length || !Number.isInteger(amount)}
                  onClick={() => {
                    if (!add(preview.slice(0, amount))) {
                      setNotice('Espace navigateur insuffisant. Diminue le nombre de brouillons à ajouter.');
                      return;
                    }
                    recordAdded(preview.slice(0, amount));
                    const rest = preview.slice(amount);
                    select(false);
                    pick(rest.map((j) => j.key));
                    omit([]);
                    setPreview(rest);
                    setAmount(Math.min(amount, rest.length));
                    setNotice('Dossiers ajoutés à Mes candidatures. Aucune transmission.');
                  }}
                >
                  Ajouter {amount} {amount === 1 ? 'brouillon' : 'brouillons'} au suivi
                </button>
              </div>
            )}
          </>
        )}
        {employers && <Spontaneous rows={employers} items={items} prepare={prepare} />}
        {result?.jobs.map((j) => (
          <article key={j.key || j.offerUrl}>
            <label>
              <input
                type="checkbox"
                checked={checked(j)}
                disabled={prior(j)}
                aria-label={'Inclure ' + j.position + ' · ' + j.company}
                onChange={(e) => {
                  if (selected)
                    omit(e.target.checked ? omitted.filter((k) => k !== j.key) : [...omitted, j.key]);
                  else pick(e.target.checked ? [...picked, j.key] : picked.filter((k) => k !== j.key));
                  setPreview([]);
                }}
              />{' '}
              {prior(j) ? 'Déjà dans ton historique' : 'Inclure ce poste'}
            </label>
            <small>
              {labels[j.source]} · {j.company}
            </small>
            <h3>
              <a href={j.offerUrl} target="_blank" rel="noreferrer">
                {j.position} ↗
              </a>
            </h3>
            <p>
              {[j.city, j.contract].filter(Boolean).join(' · ')} ·{' '}
              <b>Compatibilité {j.compatibility ?? Math.min(100, j.score)}/100</b>
            </p>
            {j.city && profile.city && <Journey from={profile.city} to={j.city} />}
            {(j.matches.length > 0 || j.local) && (
              <div className="reason">
                {[...(j.local ? ['Proche de ta ville'] : []), ...j.matches].join(' · ')}
              </div>
            )}
            <p>{j.description.slice(0, 220)}</p>
            {j.points && (
              <details>
                <summary>
                  {j.score} points · {j.reference} {j.similar ? '· Références similaires à comparer' : ''}
                </summary>
                {Object.entries(j.points)
                  .map(([k, v]) => k + ' +' + v)
                  .join(' · ')}
              </details>
            )}
            <p>
              {j.km != null ? j.km + ' km · ' : ''}
              {j.gaps?.join(' · ')} {j.manual ? ' · Consultation manuelle' : ''}{' '}
              {j.portalOnly ? ' · Recherche la référence sur le portail officiel' : ''}
            </p>
            <button
              className="button button-primary"
              disabled={prior(j)}
              onClick={() => {
                if (!add([j]))
                  setNotice('Espace navigateur insuffisant. Vérifie la sauvegarde dans Sessions.');
                else {
                  recordAdded([j]);
                  setPreview([]);
                }
              }}
            >
              {prior(j) ? 'Déjà ajouté' : 'Ajouter au suivi'}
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
      <RuleForm
        key={String(direct)}
        direct={direct}
        options={direct ? { ...options, sources: all.slice(0, 3), custom: '' } : options}
        items={items}
        profile={profile}
        aiReady={aiReady}
        cv={cv}
        save={save}
      />
      {direct && <Prospects />}
      {!direct && (
        <Connectors
          imported={() => {
            setSources(['local']);
            setResult(null);
          }}
        />
      )}
    </div>
  );
}
