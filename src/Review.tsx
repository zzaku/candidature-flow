import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { post } from './Sessions';
import { answerNames, type Answers } from '../shared/answers';
import type { Application } from './types';
import { bpceForm } from '../shared/posting';
import type { Choices, Preview } from '../shared/bpce';
import { siteUrl } from '../shared/contact';
import './upgrade.css';

function listenForChrome(refresh: () => void) {
  window.addEventListener('flowChrome', refresh);
  return () => window.removeEventListener('flowChrome', refresh);
}
export function useChromeClient() {
  return useSyncExternalStore(listenForChrome, () => document.documentElement.dataset.flowChrome);
}

export type ChromeBatch = { fallback: boolean; client: string; targets: Map<string, string> };
export type Check = {
  chromeTarget?: string;
  id: string;
  auto: boolean;
  eligible: boolean;
  urls: string[];
  reason: string;
};
export type Review = { results: Check[]; missing: string[]; targets: Application[]; revision: string };
export function SiteReview({
  review,
  close,
  launch,
  mark,
  changed,
}: {
  review: Review;
  close: () => void;
  launch: (
    rows: Application[],
    automated: string[],
    bpce?: { requestId: string; choices: Choices },
    chrome?: ChromeBatch,
    reuseNotice?: boolean,
  ) => Promise<void>;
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
  const platforms = selected.filter((r) => r.auto && bpceForm(r.a.offerUrl));
  const smart = selected.filter((r) => r.chromeTarget);
  const client = useChromeClient();
  const [personal, setPersonal] = useState<string>();
  const disconnected = !!personal && client !== personal;

  const [preview, show] = useState<Preview>();
  const [title, setTitle] = useState<Choices['title'] | ''>('');
  const [reuseNotice, setReuseNotice] = useState(false);
  const [accepted, accept] = useState(false);
  const [future, choose] = useState('');
  function resetChoices() {
    show(undefined);
    setReuseNotice(false);
    accept(false);
    choose('');
    setTitle('');
  }
  const needChoices = automatic && platforms.length > 0;
  const approval =
    needChoices && preview && title && accepted && future
      ? {
          requestId: preview.requestId,
          choices: { title, digest: preview.digest, processing: true as const, future: future === 'yes' },
        }
      : undefined;
  async function loadNotices() {
    setBusy(true);
    setError('');
    resetChoices();
    try {
      show(await post('/api/bpce/notices', { revision: review.revision, ids: platforms.map((x) => x.id) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const item = manual === undefined ? undefined : rows[manual];
  async function run() {
    if (busy || (needChoices && !approval)) return;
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
      if (personal && (disconnected || personal !== document.documentElement.dataset.flowChrome))
        throw Error('Connexion à Chrome interrompue. Vérifie le lot à nouveau.');
      await launch(
        selected.map((r) => r.a),
        automatic ? selected.filter((r) => r.auto).map((r) => r.id) : [],
        approval,
        client && smart.length
          ? { client, fallback: !personal, targets: new Map(smart.map((r) => [r.id, r.chromeTarget!])) }
          : undefined,
        automatic && smart.length > 1 && reuseNotice,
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
                    disabled={!r.eligible || busy}
                    checked={r.eligible && !omit.includes(r.id)}
                    onChange={(e) => {
                      resetChoices();
                      setOmit(e.target.checked ? omit.filter((id) => id !== r.id) : [...omit, r.id]);
                    }}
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
          {!!smart.length && (
            <section className="chrome-choice">
              <h3>
                SmartRecruiters · {smart.length} {smart.length === 1 ? 'offre' : 'offres'}
              </h3>
              {client ? (
                <>
                  {!document.documentElement.dataset.flowChromeVersion && (
                    <p role="alert">
                      Ancienne extension détectée. Pour activer les formulaires en plusieurs étapes, actualise
                      CandidatureFlow dans <code>chrome://extensions</code> puis recharge cette page.
                    </p>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={client === personal}
                      disabled={busy}
                      onChange={(e) => setPersonal(e.target.checked ? client : undefined)}
                    />
                    Utiliser mon Chrome habituel avec l’extension dès le départ
                  </label>
                  <p>
                    {personal === client
                      ? 'Garde cet onglet ouvert. Chaque formulaire s’ouvrira dans un nouvel onglet de ce profil Chrome. Vérifie le compte connecté.'
                      : 'Le lot démarre en session isolée. Si le navigateur ne peut pas ouvrir le formulaire avant la saisie, l’extension prend le relais dans ton Chrome. Garde cet onglet ouvert.'}
                  </p>
                </>
              ) : (
                <details>
                  <summary>Utiliser mon Chrome habituel · extension non connectée</summary>
                  <p>
                    Dans Chrome, ouvre <code>chrome://extensions</code>. Active le mode développeur, puis
                    charge le dossier <code>extension</code> du projet ou actualise l’extension existante.
                    Vérifie les accès demandés et recharge cette page.
                  </p>
                </details>
              )}
              {disconnected && (
                <p role="alert">
                  La connexion à Chrome a changé. Reconnecte l’extension et confirme ton choix ou{' '}
                  <button
                    type="button"
                    className="button button-outline"
                    onClick={() => setPersonal(undefined)}
                  >
                    Revenir au mode automatique
                  </button>
                </p>
              )}
              <small>
                Le profil, le CV et la lettre viennent du lot. Aucune ressaisie dans l’extension. Un refus du
                site arrête uniquement le dossier concerné.
              </small>
            </section>
          )}
          {selected.some((r) => r.auto) && (
            <label className="inline-check">
              <input
                type="checkbox"
                checked={automatic}
                disabled={busy}
                onChange={(e) => {
                  resetChoices();
                  setAuto(e.target.checked);
                }}
              />{' '}
              Envoyer automatiquement après validation du lot ({selected.filter((r) => r.auto).length})
            </label>
          )}
          {automatic && smart.length > 0 && (
            <section className="chrome-choice">
              <strong>Questions obligatoires sur SmartRecruiters</strong>
              <p>
                Si une réponse manque, complète le champ indiqué dans Chrome. Pendant 60 secondes, la saisie
                reprend seule après ton choix, jusqu’à l’envoi. Laisse les boutons Suivant et Envoyer à
                l’application.
              </p>
              {smart.length > 1 && (
                <label>
                  <input
                    type="checkbox"
                    checked={reuseNotice}
                    disabled={busy}
                    onChange={(e) => setReuseNotice(e.target.checked)}
                  />
                  Réutiliser dans ce lot mon accord donné dans Chrome pour la même notice obligatoire du même
                  employeur, si le texte et le lien sont identiques. Les SMS et les futures offres restent à
                  mon choix.
                </label>
              )}
            </section>
          )}
          {needChoices && (
            <section className="bpce-decisions">
              <h3>Mes choix pour BPCE ({platforms.length})</h3>
              <p>
                Ces choix valent pour ce lot uniquement. La lettre sera saisie en texte dans le champ de
                motivation et ton CV sera joint en PDF. En cas de texte différent ou de question
                supplémentaire, le dossier concerné s’arrête dans Chrome.
              </p>
              {!preview ? (
                <button className="button button-outline" disabled={busy} onClick={loadNotices}>
                  {busy ? 'Lecture des notices…' : 'Lire les deux notices BPCE'}
                </button>
              ) : (
                <>
                  <label>
                    Civilité{' '}
                    <select value={title} onChange={(e) => setTitle(e.target.value as Choices['title'])}>
                      <option value="">Choisir</option>
                      <option>Mme</option>
                      <option>M.</option>
                    </select>
                  </label>
                  {preview.notices.map((n, i) => (
                    <div key={i}>
                      <details>
                        <summary>
                          {i
                            ? 'Propositions de postes et informations métiers'
                            : 'Traitement des données de candidature'}{' '}
                          · texte intégral
                        </summary>
                        <div tabIndex={0} className="terms">
                          {n.text}
                        </div>
                      </details>
                      <p>{n.prompt}</p>
                      {i === 0 ? (
                        <label>
                          <input
                            type="checkbox"
                            checked={accepted}
                            onChange={(e) => accept(e.target.checked)}
                          />
                          J’ai lu, compris et j’accepte le traitement des données pour ces candidatures.
                        </label>
                      ) : (
                        <label>
                          Autres offres et informations métiers
                          <select value={future} onChange={(e) => choose(e.target.value)}>
                            <option value="">Choisir</option>
                            <option value="yes">J’accepte</option>
                            <option value="no">Je n’accepte pas</option>
                          </select>
                        </label>
                      )}
                    </div>
                  ))}
                </>
              )}
              <small>
                La lecture ouvre le premier formulaire public sans transmettre ton dossier. Les deux notices
                sont contrôlées à nouveau sur chaque formulaire. La case d’abonnement par e-mail reste
                décochée.
              </small>
            </section>
          )}
          <div className="session-actions">
            <button
              className="button button-outline"
              disabled={busy}
              onClick={() => {
                resetChoices();
                setManual(0);
              }}
            >
              Parcourir manuellement
            </button>
            <button
              className="button button-primary"
              disabled={
                busy ||
                disconnected ||
                !selected.length ||
                !!review.missing.length ||
                (needChoices && !approval)
              }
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
        pour la retirer. Tu gardes la main sur les choix de confidentialité.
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
