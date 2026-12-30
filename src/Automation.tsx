import { useEffect, useState, useRef, type Dispatch, type SetStateAction } from 'react';
import { post, fingerprint } from './Sessions';
import type { Application, CandidateProfile } from './types';
import { identity } from '../shared/identity';
import { posting } from '../shared/posting';
type Plan = { id: string; name: string; state: string; mode: string; enabled: number; due: number };
type Run = {
  id: string;
  rule: string;
  found: number;
  prepared: number;
  matched: number;
  state: string;
  started: number;
};
type Draft = { batch: string; state: string; n: number };
type Report = { rules: Plan[]; runs: Run[]; drafts: Draft[]; usage: { calls: number; cost: number | null } };
const modes = {
  simulation: 'Simulation',
  prepare: 'Préparation',
  prefill: 'Préremplissage web',
  submit: 'Envoi autorisé',
};
export function RuleForm({
  direct,
  options,
  profile,
  items,
  cv,
  aiReady,
  save,
}: {
  direct: boolean;
  options: unknown;
  profile: CandidateProfile;
  items: Application[];
  cv: File | null;
  aiReady: boolean;
  save: () => Promise<string>;
}) {
  const [name, setName] = useState('Ma recherche'),
    [cooldown, setCooldown] = useState(''),
    [mode, setMode] = useState('simulation'),
    [time, setTime] = useState('09:00'),
    [frequency, setFrequency] = useState('daily'),
    [limit, setLimit] = useState(5),
    [threshold, setThreshold] = useState(0),
    [message, notify] = useState(''),
    [ai, setAi] = useState(false),
    [selected, select] = useState<string[]>([]),
    [busy, setBusy] = useState(false);
  const real = ['submit', 'prefill'].includes(mode);
  const eligible = items.filter(
    (a) =>
      (direct
        ? a.kind === 'spontaneous' && a.email && a.website && !a.emailOptOut
        : a.kind === 'offer' && posting(a.offerUrl)) &&
      !a.manual &&
      a.letter &&
      a.status === 'ready' &&
      !a.sentAt,
  );
  const scope = real ? eligible.filter((a) => selected.includes(a.id)) : [];
  const problem = !name.trim()
    ? 'Donne un nom à la recherche.'
    : !profile.name.trim()
      ? 'Complète ton nom dans Mon profil.'
      : mode !== 'prepare' && !cv
        ? 'Ajoute ton CV avant la simulation ou la transmission.'
        : real && !scope.length
          ? 'Sélectionne les dossiers déjà relus pour autoriser cette règle.'
          : '';
  async function create() {
    if (
      real &&
      !confirm(
        'Autoriser cette règle récurrente pour ces seules références et le CV actuel ? Les formulaires peuvent transmettre tes données dès le préremplissage. Je confirme avoir vérifié les lettres et les destinataires.\n' +
          scope
            .map((a) =>
              [
                a.company,
                a.position,
                a.offerUrl,
                mode === 'submit' ? a.email || 'Dépôt web' : 'Préremplissage',
              ].join(' · '),
            )
            .join('\n'),
      )
    )
      return;
    setBusy(true);
    try {
      await save();
      await post('/api/rules', {
        name,
        direct,
        cooldown: direct && cooldown ? +cooldown : undefined,
        options: { ...(options as object), page: 1, ai: false },
        profile,
        mode,
        limit,
        time,
        frequency,
        threshold,
        scope,
        approved: real,
        digest: cv ? await fingerprint(cv) : undefined,
        aiLetters: mode !== 'simulation' && ai,
      });
      notify('Recherche enregistrée. Consulte Sessions pour suivre ou révoquer la règle.');
      setMode('simulation');
      select([]);
      setAi(false);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Règle non enregistrée.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel discovery">
      <summary>Enregistrer et planifier cette recherche</summary>
      <p>Les filtres actuels sont conservés. Le serveur doit rester actif. Horaires de Paris.</p>
      <div className="refine">
        <label>
          Nom
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Mode
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              select([]);
            }}
          >
            {Object.entries(modes)
              .filter(([k]) => !direct || k !== 'prefill')
              .map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
          </select>
        </label>
        <label>
          Fréquence
          <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="daily">Chaque jour</option>
            <option value="weekdays">Du lundi au vendredi</option>
            <option value="weekly">Chaque semaine</option>
            <option value="hourly">Toutes les heures</option>
          </select>
        </label>
        {frequency !== 'hourly' && (
          <label>
            Heure
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        )}
        <label>
          Maximum par passage
          <input type="number" min={1} max={100} value={limit} onChange={(e) => setLimit(+e.target.value)} />
        </label>
        {direct && (
          <label>
            Délai minimum entre spontanées (jours)
            <input
              type="number"
              min="1"
              max="3650"
              placeholder="Minimum du serveur"
              value={cooldown}
              onChange={(e) => setCooldown(e.target.value)}
            />
          </label>
        )}
        <label>
          Score minimum
          <input
            type="number"
            min={0}
            max={500}
            value={threshold}
            onChange={(e) => setThreshold(+e.target.value)}
          />
        </label>
      </div>
      {real && (
        <>
          <p>
            Les nouvelles offres restent à valider. Coche seulement les références à autoriser. Vérifie les
            URL dans la configuration du serveur.
          </p>
          {eligible.map((a) => (
            <p key={a.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(a.id)}
                  onChange={(e) =>
                    select(e.target.checked ? [...selected, a.id] : selected.filter((id) => id !== a.id))
                  }
                />{' '}
                {a.company} · {a.position} · {mode === 'submit' ? a.email || 'Site' : 'Chrome'}
              </label>
            </p>
          ))}
        </>
      )}
      {mode !== 'simulation' && aiReady && (
        <p>
          <label>
            <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} /> Autoriser Claude
            à recevoir le profil et les offres retenues pour les lettres, dans les limites du budget configuré
          </label>
        </p>
      )}
      <p>{problem}</p>
      <button className="button button-primary" disabled={!!problem || busy} onClick={create}>
        {real ? 'Vérifier et autoriser' : 'Enregistrer la recherche'}
      </button>
      <p role="status">{message}</p>
    </details>
  );
}
export function Automation() {
  const [report, setReport] = useState<Report>(),
    [error, notify] = useState('');
  useEffect(() => {
    let active = true;
    const poll = () =>
      fetch('/api/rules')
        .then((r) => r.json())
        .then((data) => {
          if (active) setReport(data);
        })
        .catch(() => notify('Planification indisponible.'));
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const act = (path: string) =>
    post(path)
      .then(() => notify('Action enregistrée.'))
      .catch((e) => notify(e.message));
  return (
    <details open={!!report?.rules.length || !!report?.drafts.length}>
      <summary>Recherches planifiées et lettres</summary>
      <p role="status">{error}</p>
      {!report?.rules.length && (
        <p>Enregistre une recherche depuis l’onglet Recherche. La simulation est proposée par défaut.</p>
      )}
      {report?.rules.map((r) => (
        <article key={r.id}>
          <strong>
            {r.name} · {modes[r.mode as keyof typeof modes]} · {r.state}
          </strong>
          {!!r.enabled && (
            <div className="session-actions">
              Prochain passage le {new Date(r.due).toLocaleString('fr-FR')}
              {r.mode === 'simulation' && (
                <button className="button button-soft" onClick={() => act('/api/rules/' + r.id + '/run')}>
                  Simuler maintenant
                </button>
              )}
              <button
                className="button button-outline"
                onClick={() => act('/api/rules/' + r.id + '/disable')}
              >
                Révoquer
              </button>
            </div>
          )}
          {report.runs
            .filter((run) => run.rule === r.id)
            .slice(0, 5)
            .map((run) => (
              <p key={run.id}>
                {new Date(run.started).toLocaleString()} · {run.found} offres uniques · {run.matched}{' '}
                pertinentes · {run.prepared} dossiers retenus · {run.state}
              </p>
            ))}
        </article>
      ))}
      {report && (
        <p>
          Claude · {report.usage.calls} appels ·{' '}
          {report.usage.cost == null ? 'coût inconnu' : report.usage.cost.toFixed(3) + ' €'}
        </p>
      )}
      {report?.drafts.map((d) => (
        <div key={d.batch + d.state} className="session-actions">
          Lettres {d.batch.slice(0, 8)} · {d.n} · {d.state}
          {['attente', 'pause'].includes(d.state) && (
            <button
              className="button button-outline"
              onClick={() => act('/api/prepare/' + d.batch + (d.state === 'pause' ? '/resume' : '/pause'))}
            >
              {d.state === 'pause' ? 'Reprendre' : 'Pause'}
            </button>
          )}
        </div>
      ))}
    </details>
  );
}
export function usePrepared(update: Dispatch<SetStateAction<Application[]>>) {
  const cursor = useRef(0);
  useEffect(() => {
    let after = Number(localStorage.getItem('flow.prepared') || 0),
      active = true,
      timer: number;
    async function poll() {
      try {
        const r = await fetch('/api/prepared?after=' + after);
        if (!r.ok) throw Error();
        const rows = await r.json();
        if (!active || !rows.length) return;
        update((current) => {
          const next = [...current];
          for (const row of rows) {
            const a = JSON.parse(row.result) as Application,
              initial = JSON.parse(row.input) as Application;
            const index = next.findIndex((v) => v.id === a.id);
            if (index < 0) {
              if (
                row.rule &&
                !next.some((i) =>
                  a.kind === 'spontaneous'
                    ? i.email === a.email
                    : identity(i.offerUrl) === identity(a.offerUrl),
                )
              )
                next.unshift(a);
              continue;
            }
            const old = next[index];
            if (
              !old.sentAt &&
              !old.letter &&
              ['draft', 'to_complete'].includes(old.status) &&
              (['position', 'company', 'description', 'notes', 'offerUrl'] as const).every(
                (k) => old[k] === initial[k],
              )
            )
              next[index] = {
                ...old,
                letter: a.letter,
                emailSubject: old.emailSubject || a.emailSubject,
                status: 'ready',
                letterSource: a.letterSource,
              };
          }
          return next;
        });
        after = rows.at(-1).seq;
        cursor.current = after;
      } catch {
      } finally {
        if (active) timer = window.setTimeout(poll, 1500);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [update]);
  return cursor;
}
