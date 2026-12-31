import { Reconcile } from './Reconcile';
import { LiveBoard } from './LiveBoard';
import { Automation } from './Automation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Application, CandidateProfile, AppConfig } from './types';
export type Job = {
  followup?: number;
  exposed?: number;
  id: number;
  application: string;
  campaign: string;
  mode: string;
  company: string;
  state: string;
  reason: string;
  status: string;
  phase: string;
  attempts: number;
  due: number;
  updated: number;
};
type Quota = { remaining: number; used: number; reserved: number; limit: number; next: number };
const reasons: Record<string, string> = {
  duplicate: 'Doublon bloqué',
  legacy: 'Ancienne file suspendue',
  legacy_web: 'Ancien dépôt à vérifier',
  unknown: 'Issue inconnue, vérifie la réception',
  forbidden: 'Portail inaccessible (403), consulte la page manuellement',
  quota: 'Plafond sur 24 h',
  manual: 'Vérification manuelle',
  review: 'Termine dans Chrome',
  cv_changed: 'CV modifié, valide à nouveau',
  approval_changed: 'Dossier ou profil modifié',
  refused: 'Adresse refusée ou à vérifier',
  recipient: 'Adresse ou message manquant',
  dns: 'Résolution DNS impossible',
  auth: 'Authentification refusée',
  temporary: 'Erreur temporaire',
  config: 'Configuration incomplète',
  connection: 'Connexion impossible',
  chrome_timeout:
    'L’extension n’a pas répondu. Actualise-la dans chrome://extensions et recharge l’application.',
  smart_connection: 'Le navigateur n’a pas pu ouvrir le formulaire. Aucune saisie effectuée.',
  chrome_lost:
    'Extension déconnectée. Garde CandidatureFlow ouvert dans Chrome. Vérifie ton dossier avant de réessayer.',
  smart_denied: 'SmartRecruiters refuse l’accès au formulaire (403 ou 401). Aucun dossier transmis.',
  smart_limit: 'SmartRecruiters limite les accès (429). Aucun dossier transmis.',
  smart_unavailable: 'SmartRecruiters ne peut pas charger le formulaire. Vérifie le site avant de réessayer.',
  smart_closed: 'Formulaire SmartRecruiters introuvable ou retiré.',
  smart_destination:
    'Lien différent de la publication SmartRecruiters autorisée. Vérifie les adresses du lot.',
  smart_ambiguous: 'Plusieurs liens de candidature différents. Vérifie le poste dans Chrome.',
  smart_consent:
    'SmartRecruiters demande ton choix de confidentialité. Lis la notice dans Chrome puis vérifie le dépôt.',
  smart_review: 'Saisie terminée. Vérifie le récapitulatif et le bouton de dépôt dans Chrome.',
  smart_city: 'Sélectionne ta ville dans la liste SmartRecruiters puis vérifie le formulaire.',
  cv_verify:
    'Le site ne confirme pas la présence du CV validé. Vérifie la pièce jointe dans Chrome avant de poursuivre.',
  smart_step:
    'Le passage à la suite n’est pas confirmé. Vérifie les messages du formulaire dans Chrome. Aucun clic répété.',
  smart_phone: 'Vérifie le numéro et l’indicatif dans Chrome. Le site n’a pas confirmé le numéro français.',
  smart_required: 'Un champ obligatoire est vide ou refusé. Vérifie le champ signalé dans Chrome.',
  smart_choice: 'Le site demande une réponse personnelle. Vérifie le choix obligatoire dans Chrome.',
  smart_form: 'La page SmartRecruiters ne présente pas de formulaire reconnu.',

  letter_review: 'Vérifie le poste et l’entreprise dans la lettre',
  invalid: 'Dossier incomplet',
  paused: 'Pause demandée',
  stop: 'Arrêt demandé',
  pdf: 'Création du PDF impossible',
  phone: 'Vérifie le numéro français dans Mon profil.',
  choices: 'Vérifie les choix et les notices BPCE dans Chrome.',
  login: 'Identification ou choix personnel requis dans Chrome.',
  unknown_form: 'Formulaire BPCE différent. Vérifie les champs et les pièces dans Chrome.',
  captcha: 'Contrôle de sécurité à résoudre dans Chrome',
  destination: 'URL non autorisée',
  validation: 'Réponse à compléter dans Chrome',
  ambiguous: 'Plusieurs formulaires ou boutons possibles',
  conflict: 'Valeur différente à vérifier',
  windows: 'Ferme un formulaire en attente',
  unverified: 'Offre non vérifiable, candidature manuelle',
  lease_expired: 'Traitement interrompu',
  confirmation: 'Accusé de réception non vérifié',
  expired: 'Offre ou campagne expirée',
};
export async function post(url: string, body: unknown = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.status === 204) return;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(data.error || 'Action impossible, vérifie la session.');
  return data;
}
export async function fingerprint(file: File) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}
export function useSessions(
  profile: CandidateProfile,
  applications: Application[],
  setApplications: React.Dispatch<React.SetStateAction<Application[]>>,
) {
  const [queue, setQueue] = useState<Job[]>([]),
    [quota, setQuota] = useState<Quota>(),
    [issue, setIssue] = useState(''),
    [offline, setOffline] = useState(false);
  const previous = useRef(new Map<number, string>());
  const [alerts, toggle] = useState(
    () =>
      localStorage.getItem('flow.alerts') === 'on' &&
      'Notification' in window &&
      Notification.permission === 'granted',
  );
  useEffect(() => {
    const seen = previous.current;
    const needs = queue.some((j) =>
      ['intervention', 'prérempli', 'incertain'].includes(j.state) ||
      (j.phase === 'manual' && j.state === 'prêt')
        ? seen.get(j.id) !== j.state + j.phase
        : false,
    );
    if (alerts && needs && seen.size && Notification.permission === 'granted') {
      try {
        new Notification('CandidatureFlow', {
          body: 'Une intervention est nécessaire. Consulte les sessions.',
          tag: 'flow-manual',
        });
      } catch {
        /* Unavailable on some mobile browsers. */
      }
    }
    previous.current = new Map(queue.map((j) => [j.id, j.state + j.phase]));
  }, [queue, alerts]);
  const revision = useRef(localStorage.getItem('flow.revision') || undefined),
    chain = useRef(Promise.resolve(''));
  const wake = useRef<() => void>(() => {});
  const refreshSoon = useCallback(() => wake.current(), []);
  function save(acceptAdditions = false) {
    const run = chain.current
      .catch(() => {})
      .then(async () => {
        const result = await post('/api/workspace', {
          profile,
          applications,
          base: revision.current,
          acceptAdditions,
        });
        if (acceptAdditions && result.additions?.length) {
          // The next render persists the combined list and obtains its revision.
          setApplications((current) =>
            current === applications ? [...result.additions, ...current] : current,
          );
          return '';
        }
        revision.current = result.revision;
        localStorage.setItem('flow.revision', result.revision);
        setIssue('');
        return result.revision as string;
      });
    chain.current = run;
    return run;
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      if (profile.name || applications.length || revision.current)
        void save(true).catch((e) => setIssue(e.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [profile, applications]);
  useEffect(() => {
    let cursor = 0,
      cancel = false,
      fetching = false,
      pending = false,
      timer: number;
    wake.current = () => {
      if (fetching) pending = true;
      else {
        clearTimeout(timer);
        timer = window.setTimeout(refresh, 60);
      }
    };
    async function refresh() {
      fetching = true;
      pending = false;
      let delay = 2500;
      try {
        const res = await fetch('/api/events?after=' + cursor, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (cancel) return;
        cursor = data.cursor;
        setQuota(data.quota);
        setOffline(false);
        if (data.tasks.length)
          setQueue((old) => {
            const states = new Map<string, string>(data.tasks.map((t: Job) => [t.campaign, t.status]));
            const rows = new Map<number, Job>([...old, ...data.tasks].map((j) => [j.id, j]));
            return [...rows.values()]
              .map((j) => ({ ...j, status: states.get(j.campaign) ?? j.status }))
              .sort((a, b) => b.id - a.id);
          });
        if (data.events.length === 200) delay = 0;
      } catch {
        if (!cancel) setOffline(true);
      }
      fetching = false;
      if (!cancel) timer = window.setTimeout(refresh, pending ? 60 : delay);
    }
    void refresh();
    return () => {
      cancel = true;
      wake.current = () => {};
      clearTimeout(timer);
    };
  }, []);
  return {
    queue,
    applications,
    quota,
    issue: offline ? 'Serveur indisponible. Dernier état connu.' : issue,
    save,
    refreshSoon,
    alerts,
    async toggleNotifications() {
      if (!('Notification' in window)) throw Error('Notifications indisponibles dans ce navigateur.');
      if (!alerts && (await Notification.requestPermission()) !== 'granted')
        throw Error('Autorise les notifications dans le navigateur et dans les réglages système.');
      localStorage.setItem('flow.alerts', alerts ? 'off' : 'on');
      toggle(!alerts);
    },
  };
}
export function Sessions({
  session,
  config,
  cv,
  restore,
}: {
  session: ReturnType<typeof useSessions>;
  config: AppConfig;
  cv: boolean;
  restore: (p: CandidateProfile, a: Application[]) => void;
}) {
  const { queue, quota, issue } = session;
  const [filters, set] = useState<Record<string, string>>({}),
    [size, more] = useState(40),
    [message, notify] = useState('');
  const run = (url: string, data?: unknown) =>
    post(url, data)
      .then(() => {
        session.refreshSoon();
        notify(
          url === '/api/tasks/clear-smart-openings'
            ? 'Dossiers débloqués. Sélectionne-les dans Mes candidatures pour vérifier les nouveaux liens.'
            : url.startsWith('/api/form/')
              ? 'Formulaire affiché dans Chrome.'
              : 'Action enregistrée.',
        );
      })
      .catch((e) => notify(e.message));
  const keys = ['campaign', 'state', 'reason', 'mode', 'company'] as const;
  const needsReview = (j: Job) => ['intervention', 'prérempli', 'incertain'].includes(j.state);
  const review = queue.filter(needsReview);
  const visible = (filters.review ? review : queue).filter((j) =>
    keys.every((k) => !filters[k] || filters[k] === j[k]),
  );
  const byID = new Map(session.applications.map((a) => [a.id, a]));
  const stalled = visible
    .flatMap((j) => {
      const a = byID.get(j.application);
      return a &&
        a.status === 'ready' &&
        !a.sentAt &&
        a.offerUrl?.startsWith('https://jobs.smartrecruiters.com/') &&
        j.mode === 'web' &&
        j.phase === 'open' &&
        j.reason === 'ambiguous' &&
        j.state === 'intervention' &&
        j.exposed === 0
        ? [{ id: j.id, title: a.company + ' · ' + a.position }]
        : [];
    })
    .slice(0, 2000);
  const when = (n: number) => new Date(n).toLocaleString('fr-FR');
  return (
    <section className="panel discovery sessions">
      <div className="upgrade-row">
        <h2>Sessions</h2>
        <button
          className="button button-outline"
          aria-pressed={session.alerts}
          onClick={() => session.toggleNotifications().catch((e) => notify(e.message))}
        >
          {session.alerts ? 'Désactiver les notifications' : 'Me prévenir si je dois intervenir'}
        </button>
      </div>
      <LiveBoard jobs={queue} reasons={reasons} command={run} refreshSoon={session.refreshSoon} />
      {issue && <p role="alert">{issue}</p>}
      <Reconcile restore={restore} />
      <p role="status">{message}</p>
      <Automation />
      <p>
        Chrome via Playwright · extension manuelle séparée · CV {cv ? 'enregistré' : 'manquant'} · SMTP{' '}
        {config.smtpReady ? 'configuré' : 'non configuré'} · IA {config.usage?.calls || 0} appels
      </p>
      <p>
        Chrome {config.chromeReady ? 'détecté' : 'à vérifier'} · {config.authorizedCount || 0} URL
        autorisée(s) · délai entre spontanées pour le même employeur {config.cooldown || 90} jours
      </p>
      <p>
        IA · plafond de {config.aiLimit || 20} appels sur 24 h ·{' '}
        {config.aiBudget ? 'budget de ' + config.aiBudget + ' €' : 'budget monétaire non configuré'}
      </p>
      {quota && (
        <p>
          Sur 24 h, {quota.used} consommé(s), {quota.reserved} réservé(s), {quota.remaining} restant(s) sur{' '}
          {quota.limit}. {!quota.remaining && 'Prochain créneau le ' + when(quota.next)}
        </p>
      )}
      <p>Un accord SMTP indique que le serveur a accepté le message. La livraison reste à vérifier.</p>
      <div className="session-actions">
        <button
          className="button button-outline"
          onClick={() =>
            void session
              .save()
              .then(() => notify('Copie vérifiée sur le serveur.'))
              .catch((e) => notify(e.message))
          }
        >
          Vérifier la sauvegarde
        </button>
        <button
          className="button button-soft"
          onClick={async () => {
            try {
              const data = await (await fetch('/api/workspace')).json();
              if (!data?.revision) return notify('Aucune copie serveur.');
              if (
                confirm(
                  'Charger les ' +
                    data.applications.length +
                    ' dossiers et le profil du serveur à la place des données de cet onglet ?',
                )
              ) {
                localStorage.setItem('flow.revision', data.revision);
                restore(data.profile, data.applications);
              }
            } catch {
              notify('Copie inaccessible.');
            }
          }}
        >
          Restaurer la copie serveur
        </button>
        <button className="button button-outline" onClick={() => run('/api/stop')}>
          Arrêter toutes les campagnes
        </button>
      </div>
      <div className="session-actions">
        {(review.length > 0 || filters.review) && (
          <button
            type="button"
            className={'button ' + (filters.review ? 'button-primary' : 'button-soft')}
            aria-pressed={!!filters.review}
            onClick={() => {
              set(filters.review ? {} : { review: 'yes' });
              more(40);
            }}
          >
            {filters.review ? 'Tous les dossiers' : 'À vérifier (' + review.length + ')'}
          </button>
        )}
        {keys.map((k, i) => (
          <label key={k}>
            {['Campagne', 'État', 'Motif', 'Canal', 'Entreprise'][i]}
            <select
              value={filters[k] || ''}
              onChange={(e) => {
                more(40);
                set({ ...filters, [k]: e.target.value });
              }}
            >
              <option value="">Tous</option>
              {[...new Set(queue.map((j) => j[k]).filter(Boolean))].map((v) => (
                <option key={v} value={v}>
                  {k === 'campaign' ? v.slice(0, 8) : reasons[v] || v}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {!!stalled.length && (
        <div className="upgrade">
          <h3>Ouvertures SmartRecruiters bloquées ({stalled.length})</h3>
          <p>
            La saisie automatique n’a pas commencé. Si tu as terminé un dépôt toi-même, confirme-le d’abord
            sur sa ligne. Ferme les anciennes fenêtres avant de débloquer les autres dossiers.
          </p>
          <details>
            <summary>Voir les postes concernés</summary>
            <ul>
              {stalled.map((r) => (
                <li key={r.id}>{r.title}</li>
              ))}
            </ul>
          </details>
          <button
            type="button"
            className="button button-outline"
            onClick={() => {
              if (
                confirm(
                  'As-tu vérifié qu’aucune de ces candidatures n’a été déposée et fermé les formulaires ? Les anciennes tentatives seront annulées. Aucun envoi ne sera lancé.\n' +
                    stalled.map((r) => r.title).join('\n'),
                )
              )
                void run('/api/tasks/clear-smart-openings', {
                  ids: stalled.map((r) => r.id),
                  verified: true,
                });
            }}
          >
            Débloquer les dossiers sans dépôt ({stalled.length})
          </button>
        </div>
      )}
      <p>
        {visible.length} dossier(s) ·{' '}
        {[...new Set(visible.map((j) => j.state))]
          .map((s) => visible.filter((j) => j.state === s).length + ' ' + s)
          .join(' · ')}
      </p>
      {!queue.length && <p>Lance une simulation depuis Mes candidatures pour suivre ton premier lot.</p>}
      {visible.slice(0, size).map((j, i) => (
        <article key={j.id}>
          {visible[i - 1]?.campaign !== j.campaign && (
            <div className="session-actions">
              <strong>
                Lot {j.campaign.slice(0, 8)} · {j.status}
              </strong>
              {['active', 'pause'].includes(j.status) && (
                <>
                  <button
                    className="button button-soft"
                    onClick={() =>
                      run('/api/sessions/' + j.campaign + (j.status === 'pause' ? '/resume' : '/pause'))
                    }
                  >
                    {j.status === 'pause' ? 'Reprendre' : 'Pause'}
                  </button>
                  <button
                    className="button button-outline"
                    onClick={() => run('/api/sessions/' + j.campaign + '/stop')}
                  >
                    Arrêter
                  </button>
                </>
              )}
              <a href={'/api/sessions/' + j.campaign + '/diagnostic'}>Diagnostic anonymisé</a>
            </div>
          )}
          <strong>
            {j.followup ? 'Relance · ' : ''}
            {j.company || 'Ancien dossier'}
            {j.mode === 'web' && byID.get(j.application)?.position
              ? ' · ' + byID.get(j.application)?.position
              : ''}{' '}
            · {j.mode} · {j.state}
          </strong>
          <p>
            {reasons[j.reason] || j.reason} · {j.phase} · {j.attempts} tentative(s) ·{' '}
            {j.state === 'attente' ? 'Dès le ' + when(j.due) : when(j.updated)}
          </p>
          {j.mode === 'web' &&
            j.reason.startsWith('smart_') &&
            byID.get(j.application)?.offerUrl?.startsWith('https://jobs.smartrecruiters.com/') && (
              <a href={byID.get(j.application)?.offerUrl} target="_blank" rel="noreferrer">
                Consulter l’annonce SmartRecruiters
              </a>
            )}
          {needsReview(j) && (
            <div className="session-actions">
              {j.mode === 'web' && (
                <button className="button button-soft" onClick={() => run('/api/form/' + j.id)}>
                  Retrouver le formulaire
                </button>
              )}
              {['sent', 'clear'].map((action) => (
                <button
                  key={action}
                  className="button button-outline"
                  onClick={() => {
                    if (
                      confirm(
                        action === 'sent'
                          ? 'Réception vérifiée auprès du destinataire ?'
                          : 'As-tu vérifié qu’aucune candidature n’a été transmise et fermé le formulaire ? Une nouvelle validation sera nécessaire.',
                      )
                    )
                      void run('/api/tasks/' + j.id + '/resolve', { verified: true, action });
                  }}
                >
                  {action === 'sent' ? 'Confirmer manuellement' : 'Aucun dépôt vérifié'}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
      {visible.length > size && (
        <button className="button button-soft" onClick={() => more(size + 40)}>
          Afficher la suite
        </button>
      )}
    </section>
  );
}
