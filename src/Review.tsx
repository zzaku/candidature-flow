import { useEffect, useRef, useState } from 'react';
import { post } from './Sessions';
import { answerNames, type Answers } from '../shared/answers';
import type { Application } from './types';
import { siteUrl } from '../shared/contact';
import './upgrade.css';

export type Check = { id: string; auto: boolean; eligible: boolean; urls: string[]; reason: string };
export type Review = { results: Check[]; missing: string[]; targets: Application[] };
export function SiteReview({
  review,
  close,
  launch,
  mark,
  changed,
}: {
  review: Review;
  close: () => void;
  launch: (rows: Application[], auto: boolean) => Promise<void>;
  mark: (id: string) => void;
  changed: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const [omit, setOmit] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [automatic, setAuto] = useState(false),
    [manual, setManual] = useState<number>();
  const [done, setDone] = useState<string[]>([]);
  const dossiers = new Map(review.targets.map((a) => [a.id, a]));
  const rows = review.results
    .map((check) => ({ ...check, a: dossiers.get(check.id)! }))
    .filter((x) => x.a && !done.includes(x.id));
  const selected = rows.filter((r) => r.eligible && !omit.includes(r.id));
  const urls = [...new Set(selected.flatMap((r) => r.urls))];
  const item = manual === undefined ? undefined : rows[manual];
  async function run() {
    setError('');
    setBusy(true);
    try {
      if (urls.length) {
        if (
          !confirm(
            'Autoriser pendant 30 jours uniquement les adresses affichées pour les dossiers cochés ? Tu peux les retirer dans Configuration.',
          )
        )
          return;
        await post('/api/permissions', { urls, enable: true, confirmed: true });
        changed();
      }
      await launch(
        selected.map((r) => r.a),
        automatic,
      );
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className="review discovery" onCancel={close}>
      <div className="upgrade-row">
        <h2>{item ? 'Parcours manuel' : 'Vérification des sites'}</h2>
        <button className="button button-outline" onClick={close}>
          Fermer
        </button>
      </div>
      {item && manual !== undefined ? (
        <>
          <p>
            Site {manual + 1} sur {rows.length} · {item.reason}
          </p>
          <h3>
            {item.a.company} · {item.a.position}
          </h3>
          <a href={siteUrl(item.a)} target="_blank" rel="noreferrer">
            Ouvrir le formulaire ↗
          </a>
          <p>
            <a href="/api/cv" download="CV.pdf">
              Télécharger le CV
            </a>
          </p>
          <details>
            <summary>Relire et copier la lettre</summary>
            <p style={{ whiteSpace: 'pre-line' }}>{item.a.letter}</p>
            <button
              className="button button-soft"
              onClick={() =>
                navigator.clipboard
                  .writeText(item.a.letter)
                  .catch(() => setError('Sélectionne le texte pour le copier.'))
              }
            >
              Copier
            </button>
          </details>
          <div className="session-actions">
            <button className="button button-outline" onClick={() => setManual(undefined)}>
              Liste
            </button>
            <button
              className="button button-soft"
              onClick={() => setManual(manual + 1 < rows.length ? manual + 1 : undefined)}
            >
              Passer
            </button>
            <button
              className="button button-primary"
              onClick={() => {
                if (confirm('As-tu vérifié la confirmation de dépôt de ce dossier ?')) {
                  mark(item.id);
                  setDone([...done, item.id]);
                  if (rows.length === 1) close();
                  else setManual(Math.min(manual, rows.length - 2));
                }
              }}
            >
              Dépôt vérifié · Suivant
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {selected.length} sur {rows.length} en mode assisté. Les contrôles de sécurité et les choix
            personnels restent à ta charge.
          </p>
          {review.missing.length > 0 && (
            <p role="alert">Complète dans Mon profil · {review.missing.join(', ')}</p>
          )}
          <div className="review-list">
            {rows.map((r) => (
              <article key={r.id}>
                <label>
                  <input
                    type="checkbox"
                    disabled={!r.eligible}
                    checked={r.eligible && !omit.includes(r.id)}
                    onChange={(e) =>
                      setOmit(e.target.checked ? omit.filter((id) => id !== r.id) : [...omit, r.id])
                    }
                  />
                  {r.a.company} · {r.a.position}
                </label>
                <small>
                  {r.reason} ·{' '}
                  <a target="_blank" rel="noreferrer" href={siteUrl(r.a)}>
                    Consulter ↗
                  </a>
                </small>
                {r.urls.length > 0 && (
                  <details>
                    <summary>
                      Autoriser {new URL(r.urls[0]).hostname} · {r.urls.length} lien(s)
                    </summary>
                    {r.urls.map((u) => (
                      <p key={u}>{u}</p>
                    ))}
                  </details>
                )}
              </article>
            ))}
          </div>
          {selected.some((r) => r.auto) && (
            <label className="inline-check">
              <input type="checkbox" checked={automatic} onChange={(e) => setAuto(e.target.checked)} />{' '}
              Autoriser le clic final sur {selected.filter((r) => r.auto).length} formulaire(s) compatible(s)
              après les contrôles
            </label>
          )}
          <div className="session-actions">
            <button className="button button-outline" onClick={() => setManual(0)}>
              Parcourir manuellement
            </button>
            <button
              className="button button-primary"
              disabled={busy || !selected.length || !!review.missing.length}
              onClick={run}
            >
              {urls.length ? 'Autoriser et continuer' : 'Continuer'} ({selected.length})
            </button>
          </div>
          <small>
            La confirmation suivante détaille les transmissions. Le préremplissage peut déjà partager tes
            données.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
export function Permissions({ changed }: { changed: () => void }) {
  const [rows, set] = useState<{ url: string; fixed: boolean }[]>([]),
    [error, notify] = useState('');
  useEffect(() => {
    fetch('/api/permissions')
      .then((r) => r.json())
      .then(set)
      .catch(() => notify('Lecture impossible.'));
  }, []);
  return (
    <details className="panel discovery upgrade">
      <summary>Sites autorisés ({rows.length})</summary>
      <p>
        Sélectionne des lettres prêtes puis « Enchaîner les sites » pour approuver les liens exacts. Les
        autorisations locales expirent après 30 jours.
      </p>
      {rows.map((r) => (
        <article key={r.url}>
          {r.url}{' '}
          {r.fixed ? (
            'Défini dans la configuration du serveur'
          ) : (
            <button
              className="button button-soft"
              onClick={() =>
                post('/api/permissions', { urls: [r.url], enable: false, confirmed: true })
                  .then((data) => {
                    set(data);
                    changed();
                  })
                  .catch(() => notify('Révocation impossible.'))
              }
            >
              Retirer
            </button>
          )}
        </article>
      ))}
      {error}
    </details>
  );
}
export function AnswerBook({ value = {}, save }: { value?: Answers; save: (v: Answers) => void }) {
  const [draft, set] = useState(value),
    [note, notify] = useState('');
  return (
    <details className="panel discovery upgrade">
      <summary>Mes réponses de formulaire ({Object.values(value).filter(Boolean).length})</summary>
      <p>
        Seules les réponses validées seront réutilisées sur les sites autorisés. Efface une valeur puis valide
        pour la retirer. Les cases de consentement restent manuelles.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim())));
          notify('Réponses validées pour les prochains dossiers.');
        }}
      >
        {(Object.keys(answerNames) as (keyof Answers)[]).map((k) => (
          <label key={k}>
            {answerNames[k]}
            <input
              maxLength={240}
              type={
                k === 'availability'
                  ? 'date'
                  : ['linkedin', 'github', 'portfolio'].includes(k)
                    ? 'url'
                    : 'text'
              }
              value={draft[k] || ''}
              onChange={(e) => {
                notify('');
                set({ ...draft, [k]: e.target.value });
              }}
            />
          </label>
        ))}
        <button className="button button-primary">Valider mes réponses</button>
      </form>
      <p role="status">{note}</p>
    </details>
  );
}
