import { useEffect, useState, type CSSProperties } from 'react';
import {
  accents,
  actions,
  fields,
  isClick,
  windowLimit,
  type Board,
  type Frame,
  type Rect,
  type Run,
} from '../shared/live';
import './live.css';

type Job = { id: number; company: string; state: string; mode: string; status: string; campaign: string };
type Props = {
  jobs: Job[];
  reasons: Record<string, string>;
  command: (url: string) => void;
  refreshSoon: () => void;
};
const empty: Board = { runs: [], held: [] };
function useBoard() {
  const [board, setBoard] = useState(empty);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const source = new EventSource('/api/live');
    source.onmessage = (e) => {
      setBoard(JSON.parse(e.data));
      setOffline(false);
    };
    source.onerror = () => setOffline(true);
    return () => source.close();
  }, []);
  return { board, offline };
}

function label(frame: Frame) {
  if (frame.action === 'manual' && frame.field) {
    if (frame.done) return 'Réponse dans Chrome · ' + fields[frame.field];
    return (
      (frame.field === 'privacy'
        ? 'Lis la notice et indique ton choix dans Chrome'
        : fields[frame.field] + ' à compléter dans Chrome') + ' · reprise automatique pendant 60 s'
    );
  }
  if (isClick(frame.action)) return (frame.done ? 'Clic sur « ' : 'Cible « ') + actions[frame.action] + ' »';
  return actions[frame.action] + (frame.field ? ' · ' + fields[frame.field] : '');
}
function place([x, y, w, h]: Rect) {
  return { left: x / 10 + '%', top: y / 10 + '%', width: w / 10 + '%', height: h / 10 + '%' };
}
function FormMap({ frame, history }: { frame: Frame; history: Frame[] }) {
  const { controls, target } = frame.layout || { controls: [] };
  const x = target && (target[0] + target[2] / 2) / 10;
  const y = target && (target[1] + target[3] / 2) / 10;
  const completed = new Set(
    history
      .filter(
        (f) =>
          f.step === frame.step && f.done && !isClick(f.action) && f.seq <= frame.seq && f.layout?.target,
      )
      .map((f) => String(f.layout!.target)),
  );
  return (
    <div className="live-map" aria-hidden="true">
      {controls.length || target ? (
        <div className="live-paper">
          <div className="live-form">
            {controls.map((box, i) => (
              <i className={completed.has(String(box)) ? 'marked' : ''} key={i} style={place(box)} />
            ))}
            {target && (
              <>
                <i className="live-target" style={place(target)} />
                <div className="live-cursor" style={{ left: x + '%', top: y + '%' }}>
                  {frame.done && isClick(frame.action) && <span className="live-click" key={frame.seq} />}
                  <svg viewBox="0 0 24 28" width="23" height="27">
                    <path
                      d="M2 2 22 16 12.5 17 7 25Z"
                      stroke="white"
                      fill="currentColor"
                      strokeLinejoin="round"
                      strokeWidth="2"
                    />
                  </svg>
                  <span className={'live-tag' + (x! > 58 ? ' flip' : '') + (y! > 75 ? ' above' : '')}>
                    {frame.field
                      ? fields[frame.field]
                      : isClick(frame.action)
                        ? frame.done
                          ? 'Clic'
                          : 'Cible'
                        : 'Lien'}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <span className="live-wait">
          {frame.action === 'open'
            ? frame.done
              ? 'Page ouverte'
              : 'Ouverture du portail'
            : 'Aucune position visible'}
        </span>
      )}
    </div>
  );
}

// Only fixture coordinates. Demonstration never calls the queue or any site.
function demoRun(slot: number): Run {
  const top: Rect[] = [
    [0, 0, 470, 180],
    [530, 0, 470, 180],
    [0, 280, 1000, 180],
    [0, 560, 1000, 180],
    [610, 840, 390, 160],
  ];
  const end: Rect[] = [
    [0, 0, 1000, 180],
    [0, 270, 1000, 420],
    [430, 800, 570, 200],
  ];
  const order: [Frame['action'], Frame['field'], number][] = [
    ['fill', 'first', 0],
    ['fill', 'last', 1],
    ['fill', 'email', 2],
    ['fill', 'phone', 3],
    ['next', undefined, 4],
    ['upload', 'cv', 0],
    ['fill', 'letter', 1],
    ['submit', undefined, 2],
  ];
  return {
    id: -slot - 1,
    started: 0,
    slot,
    frames: order.map(([action, field, index], i) => {
      const controls = i < 5 ? top : end;
      return {
        action,
        field,
        seq: i + 1,
        at: i * 1250,
        step: i < 5 ? 1 : 2,
        layout: { controls, target: controls[index] },
        done: true,
      };
    }),
  };
}
const demos = [demoRun(0), demoRun(1)];

function Card({
  run,
  name,
  demoIndex,
  canFocus,
  focus,
  reason,
  speed,
}: {
  run: Run;
  name: string;
  demoIndex?: number;
  canFocus: boolean;
  focus: () => void;
  reason?: string;
  speed: number;
}) {
  const [large, zoom] = useState(false);
  const frames = run.frames;
  const last = frames.at(-1)?.seq ?? 0;
  const first = frames[0]?.seq ?? 0;
  const [current, show] = useState(last);
  const [replay, setReplay] = useState(false);
  const demo = demoIndex !== undefined;
  useEffect(() => {
    if (demo) return;
    if (current >= last && !replay) return;
    // Smooth short bursts in the viewer only. Longer bursts catch up in under one second.
    const timer = setTimeout(
      () => {
        if (current >= last) setReplay(false);
        else show(Math.max(first, current + 1, replay ? 0 : last - 4));
      },
      replay ? 930 / speed : 165,
    );
    return () => clearTimeout(timer);
  }, [current, last, first, demo, replay, speed]);
  const frame = demo
    ? frames[(demoIndex + 2 * run.slot) % frames.length]
    : (frames.find((f) => f.seq === current) ?? frames.at(-1));
  const done = run.result && !replay && current >= last;
  const ok = run.result?.state === 'confirmé web';
  const recent = frames.filter((f) => f.seq <= (frame?.seq || 0)).slice(-3);
  return (
    <section
      className={'live-card' + (large ? ' enlarged' : '')}
      style={{ '--accent': accents[run.slot] } as CSSProperties}
      aria-label={name}
    >
      <div className="live-card-title">
        <span className="live-number">{run.slot + 1}</span>
        <strong>{name}</strong>
        <button type="button" aria-pressed={large} onClick={() => zoom(!large)}>
          {large ? 'Réduire' : 'Agrandir'}
        </button>
        <span>{replay ? 'Relecture' : frame ? 'Étape ' + frame.step : 'Préparation'}</span>
      </div>
      {frame ? (
        <FormMap frame={frame} history={frames} />
      ) : (
        <div className="live-map">
          <span className="live-wait">Préparation du dossier</span>
        </div>
      )}
      <div className="live-state">
        <strong role="status">
          {done
            ? ok
              ? 'Dépôt confirmé'
              : run.result!.state
            : frame
              ? label(frame)
              : 'Vérification des pièces'}
        </strong>
        {done && !ok && reason && <span>{reason}</span>}
        {frame && !frame.layout?.target && frame.action !== 'open' && frame.action !== 'manual' && (
          <span>Cible non visible sur le formulaire</span>
        )}
        <ol aria-label="Derniers gestes">
          {recent.map((f) => (
            <li key={f.seq}>
              <span>{f.done ? '✓' : '…'}</span>
              {label(f)}
              <small>+{((f.at - run.started) / 1000).toFixed(1).replace('.', ',')} s</small>
            </li>
          ))}
        </ol>
        {(canFocus || (run.result && frames.length > 1)) && (
          <div className="live-links">
            {canFocus && (
              <button type="button" onClick={focus}>
                Voir dans Chrome
              </button>
            )}
            {run.result && frames.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  show(replay ? last : first);
                  setReplay(!replay);
                }}
              >
                {replay ? 'Fin de la relecture' : 'Revoir les gestes'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
export function LiveBoard({ jobs, reasons, command, refreshSoon }: Props) {
  const { board, offline } = useBoard();
  const transitions = board.runs.map((r) => r.id + '-' + (r.result?.at || r.started)).join(',');
  useEffect(() => {
    if (transitions) refreshSoon();
  }, [transitions, refreshSoon]);
  const [preview, setPreview] = useState(false);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [position, setPosition] = useState(0);
  const active = board.runs.filter((r) => !r.result);
  const demo = preview && !active.length;
  const recent = board.runs.filter((r) => r.result).sort((a, b) => b.result!.at - a.result!.at);
  const visible = demo ? demos : [...active, ...recent].slice(0, 3).sort((a, b) => a.slot - b.slot);
  const waiting = jobs.filter(
    (j) => j.mode === 'web' && j.state === 'attente' && j.status === 'active',
  ).length;
  const batch = jobs.find((j) => active.some((r) => r.id === j.id));
  const held = board.held;
  const samples = recent.filter((r) => r.frames.length > 1).map((r) => r.result!.at - r.started);
  const duration = samples.length ? samples.reduce((n, x) => n + x, 0) / samples.length : 0;
  const eta = duration * Math.ceil((waiting + active.length) / Math.max(1, active.length));
  const [errors, history] = useState<Run[]>([]);
  useEffect(() => {
    let stale = false;
    fetch('/api/live/errors')
      .then((r) => r.json())
      .then((data) => {
        if (!stale) history(data);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [transitions]);
  useEffect(() => {
    if (active.length) setPreview(false);
    if (!demo || paused) return;
    const timer = setInterval(() => setPosition((i) => i + 1), 1250 / speed);
    return () => clearInterval(timer);
  }, [demo, paused, speed, active.length]);
  return (
    <section className="live" aria-label="Suivi des formulaires">
      <div className="live-bar">
        <div>
          <div className="live-title">
            <h3>Suivi des formulaires</h3>
            <span
              className={'live-badge ' + (demo ? 'sample' : offline ? 'lost' : active.length ? 'online' : '')}
            >
              {demo
                ? 'Démo sans envoi'
                : offline
                  ? 'Reconnexion…'
                  : active.length
                    ? active.length + ' en direct'
                    : board.runs.length
                      ? 'Derniers gestes'
                      : 'En veille'}
            </span>
          </div>
          {!demo && (
            <p>
              Capacité actuelle · {board.capacity || 3} sites au maximum
              {eta > 0 &&
                active.length > 0 &&
                ' · environ ' + Math.max(1, Math.ceil(eta / 60000)) + ' min restantes hors interventions'}
            </p>
          )}
          <p>
            {demo
              ? 'Deux dossiers fictifs. Aucun site contacté.'
              : 'Un curseur par dossier. Les données saisies restent masquées.'}
          </p>
        </div>
        <div className="live-tools">
          {(demo || visible.some((r) => r.result && r.frames.length > 1)) && (
            <label>
              Lecture
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                <option value="0.5">× 0,5</option>
                <option value="1">× 1</option>
                <option value="2">× 2</option>
              </select>
            </label>
          )}
          {demo && (
            <button type="button" onClick={() => setPaused(!paused)}>
              {paused ? 'Reprendre la démo' : 'Pause démo'}
            </button>
          )}
          {!active.length && (
            <button
              type="button"
              className="live-primary"
              onClick={() => {
                setPreview(!preview);
                setPaused(false);
                setPosition(0);
              }}
            >
              {demo ? 'Quitter la démo' : 'Voir la démo'}
            </button>
          )}
          {batch && (batch.status === 'active' || batch.status === 'pause') && (
            <button
              type="button"
              onClick={() =>
                command('/api/sessions/' + batch.campaign + (batch.status === 'pause' ? '/resume' : '/pause'))
              }
            >
              {batch.status === 'pause' ? 'Reprendre le lot' : 'Suspendre le lot'}
            </button>
          )}
        </div>
      </div>
      {!demo && (held.length > 0 || waiting > 0) && (
        <div className="live-notice">
          <span>
            {waiting} en attente · {held.length}/{windowLimit} fenêtres à vérifier.
            {held.length >= windowLimit && ' Ferme une fenêtre après vérification pour libérer une place.'}
          </span>
          {held.length > 0 && (
            <button type="button" onClick={() => command('/api/form/' + held[0])}>
              Voir le premier formulaire
            </button>
          )}
        </div>
      )}
      {!!visible.length && (
        <div className="live-grid">
          {visible.map((r) => (
            <Card
              key={r.id + '-' + r.started}
              run={r}
              demoIndex={demo ? position : undefined}
              speed={speed}
              name={
                demo
                  ? ['Atelier Horizon', 'Studio Rivage'][r.slot]
                  : jobs.find((j) => j.id === r.id)?.company || 'Dossier n° ' + r.id
              }
              canFocus={!demo && (held.includes(r.id) || (!r.result && !!r.frames[0]?.done))}
              focus={() => command('/api/form/' + r.id)}
              reason={r.result && reasons[r.result.reason]}
            />
          ))}
        </div>
      )}
      {!!errors.length && (
        <details className="live-history">
          <summary>Revoir les incidents anonymisés ({errors.length})</summary>
          <p>
            Les 20 derniers incidents restent disponibles en mémoire pendant 24 h au maximum, jusqu’au
            redémarrage du serveur.
          </p>
          <button
            onClick={async () => {
              if ((await fetch('/api/live/errors', { method: 'DELETE' })).ok) history([]);
            }}
          >
            Effacer l’historique visuel
          </button>
          <div className="live-grid">
            {errors.map((r, i) => (
              <Card
                key={r.id}
                run={r}
                name={'Incident ' + (errors.length - i)}
                speed={speed}
                canFocus={false}
                focus={() => {}}
                reason={reasons[r.result!.reason]}
              />
            ))}
          </div>
        </details>
      )}
      {!visible.length && (
        <p>
          Dans <b>Mes candidatures</b>, sélectionne les dossiers et choisis jusqu’à trois sites en parallèle
          avant de cliquer sur <b>Enchaîner les sites</b>.
        </p>
      )}
    </section>
  );
}
