import { useEffect, useState } from 'react';
import { fingerprint, post, type useSessions } from './Sessions';
import type { Application, CandidateProfile } from './types';
import { validEmail } from '../shared/contact';
type Props = {
  applications: Application[];
  profile: CandidateProfile;
  session: ReturnType<typeof useSessions>;
  cv: File | null;
  smtp: boolean;
  update: (id: string, patch: Partial<Application>) => void;
};
const labels = { replied: 'Réponse', interview: 'Entretien', rejected: 'Refus' };
type Match = { id: string; status: keyof typeof labels; subject: string; time: number };
const day = 86400000;
function source(a: Application) {
  if (a.source && a.source !== 'local')
    return (
      (
        {
          france: 'France Travail',
          smart: 'SmartRecruiters',
          bpce: 'BPCE',
          csp: 'Service public',
          region: 'Région Île-de-France',
          lever: 'Lever',
          greenhouse: 'Greenhouse',
        } as Record<string, string>
      )[a.source] || a.source
    );
  try {
    return new URL(a.offerUrl || a.website).hostname;
  } catch {
    return a.kind === 'spontaneous' ? 'Spontanée' : 'Autre';
  }
}
export function Followup({ applications, profile, session, cv, smtp, update }: Props) {
  const [group, groupBy] = useState('source'),
    [mail, access] = useState({ outlook: false, gmail: false }),
    [matches, suggest] = useState<Match[]>([]),
    [note, notify] = useState(''),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ id: string; subject: string; body: string; when: string }>();
  useEffect(() => {
    fetch('/api/mailbox')
      .then((r) => r.json())
      .then(access)
      .catch(() => {});
  }, []);
  const sent = applications.filter(
    (a) => a.sentAt || ['sent', 'interview', 'rejected', 'replied'].includes(a.status),
  );
  const pending = sent
    .filter((a) => a.status === 'sent' && a.sentAt && Number.isFinite(Date.parse(a.sentAt)))
    .sort((a, b) => a.sentAt!.localeCompare(b.sentAt!));
  const groups = new Map<string, Application[]>();
  for (const a of sent) {
    const key = group === 'source' ? source(a) : a.position.trim() || 'Poste non précisé';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(a);
  }
  const count = (arr: Application[], status: string) => arr.filter((a) => a.status === status).length;
  async function check(provider: string, file?: File) {
    if (
      !file &&
      !confirm(
        'Lire les expéditeurs, dates et objets des 30 derniers messages de la boîte de réception ' +
          provider +
          ' pour proposer des rapprochements locaux ?',
      )
    )
      return;
    setBusy(true);
    notify('Lecture en cours…');
    suggest([]);
    try {
      const data = new FormData();
      data.append('confirmed', 'yes');
      data.append('revision', await session.save());
      data.append('provider', provider);
      if (file) data.append('message', file);
      const r = await fetch('/api/mailbox', { method: 'POST', body: data });
      if (!r.ok) throw Error('Échec de lecture. Vérifie le fichier, le jeton et la sauvegarde.');
      const rows: Match[] = await r.json();
      suggest(rows);
      notify(rows.length ? 'Vérifie chaque proposition.' : 'Aucune réponse associée avec certitude.');
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function schedule(a: Application, original: number) {
    if (!draft || !cv || !smtp || busy || draft.id !== a.id) return;
    const start = Date.parse(draft.when);
    if (!Number.isFinite(start) || start < Date.now() + 60000)
      return notify('Choisis une date dans plus d’une minute.');
    if (
      !confirm(
        'Programmer un e-mail réel sans pièce jointe à ' +
          a.email +
          ' le ' +
          new Date(start).toLocaleString('fr-FR') +
          ' ?\n' +
          draft.subject +
          '\n\n' +
          draft.body,
      )
    )
      return;
    setBusy(true);
    try {
      const result = await post('/api/queue', {
        mode: 'smtp',
        start,
        approved: true,
        profile,
        digest: await fingerprint(cv),
        revision: await session.save(),
        requestId: crypto.randomUUID(),
        items: [
          {
            followup: original,
            id: a.id,
            to: a.email,
            letter: a.letter,
            company: a.company,
            kind: a.kind,
            candidateName: profile.name,
            url: a.offerUrl,
            validated: true,
            subject: draft.subject,
            body: draft.body,
          },
        ],
      });
      if (!result.count)
        throw Error('Relance refusée. Vérifie le destinataire, le dossier et les doublons dans Sessions.');
      session.refreshSoon();
      setDraft(undefined);
      notify('Relance programmée. Tu peux l’arrêter dans Sessions.');
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel discovery upgrade">
      <summary>
        Réponses et relances · {count(sent, 'interview')} entretien(s) · {count(sent, 'rejected')} refus
      </summary>
      <div className="upgrade-row">
        <h3>Bilan des candidatures envoyées</h3>
        <select
          aria-label="Regrouper les candidatures"
          value={group}
          onChange={(e) => groupBy(e.target.value)}
        >
          <option value="source">Par source</option>
          <option value="role">Par poste</option>
        </select>
      </div>
      <div className="upgrade-list">
        <table className="response-table">
          <thead>
            <tr>
              <th>Groupe</th>
              <th>Envois</th>
              <th>Réponses</th>
              <th>Entretiens</th>
              <th>Refus</th>
            </tr>
          </thead>
          <tbody>
            {[...groups].map(([key, list]) => (
              <tr key={key}>
                <td>{key}</td>
                <td>{list.length}</td>
                <td>{count(list, 'replied')}</td>
                <td>{count(list, 'interview')}</td>
                <td>{count(list, 'rejected')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Rapprocher mes réponses</h3>
      <p>
        Lecture ponctuelle des en-têtes. Chaque changement de statut demande ta validation. Les messages ne
        sont pas conservés.
      </p>
      <div className="session-actions">
        {(['gmail', 'outlook'] as const).map((provider) => (
          <button
            key={provider}
            disabled={busy || !mail[provider]}
            className="button button-outline"
            onClick={() => check(provider)}
          >
            {provider === 'gmail' ? 'Gmail' : 'Outlook'}
            {!mail[provider] ? ' · accès à configurer' : ''}
          </button>
        ))}
        <label>
          Importer une réponse .eml (2 Mo)
          <input
            type="file"
            accept=".eml"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void check('file', f);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {matches.map((m) => {
        const a = pending.find((a) => a.id === m.id);
        return (
          a && (
            <article key={m.id}>
              {a.company} · {a.position} — {m.subject}{' '}
              <button
                className="button button-soft"
                onClick={() => {
                  update(m.id, { status: m.status });
                  notify('Statut mis à jour.');
                }}
              >
                Valider · {labels[m.status]}
              </button>
            </article>
          )
        );
      })}
      <h3>Calendrier des relances · J+7</h3>
      <small>
        Une seule relance par envoi SMTP accepté. Vérifie les réponses avant de programmer. L’application doit
        rester lancée. Les quotas et les contrôles du dossier s’appliquent aussi aux relances.
      </small>
      {pending.length === 0 && <p>Aucune relance prévue.</p>}
      <div className="upgrade-list">
        {pending.map((a) => {
          const jobs = session.queue.filter((j) => j.application === a.id && j.mode === 'smtp');
          const parent = jobs.find((j) => j.state === 'accepté SMTP' && !j.followup);
          const follow = jobs.find(
            (j) =>
              j.followup &&
              !['exclu', 'doublon', 'expiré', 'annulé', 'erreur avant transmission'].includes(j.state),
          );
          const time = Date.parse(a.sentAt!) + 7 * day;
          const date = new Date(Math.max(Date.now() + 3600000, time));
          return (
            <article key={a.id}>
              <div className="upgrade-row">
                <span>
                  {new Date(time).toLocaleDateString('fr-FR')} · {a.company} — {a.position}
                </span>
                {follow ? (
                  <small>
                    Relance · {follow.state} · {new Date(follow.due).toLocaleString('fr-FR')}
                  </small>
                ) : parent && !a.emailOptOut && validEmail(a.email) && smtp && cv ? (
                  <button
                    className="button button-soft"
                    onClick={() =>
                      setDraft({
                        id: a.id,
                        subject: 'Suivi de ma candidature – ' + a.position,
                        body:
                          'Bonjour,\n\nJe me permets de revenir vers vous au sujet de ma candidature pour ' +
                          (a.position || 'un poste chez ' + a.company) +
                          '. Je reste disponible pour échanger avec vous.\n\nCordialement,\n' +
                          profile.name,
                        when: new Date(date.getTime() - date.getTimezoneOffset() * 60000)
                          .toISOString()
                          .slice(0, 16),
                      })
                    }
                  >
                    Préparer une relance
                  </button>
                ) : (
                  <small>Suivi manuel</small>
                )}
              </div>
              {parent && !follow && draft?.id === a.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void schedule(a, parent.id);
                  }}
                >
                  <label>
                    Date et heure
                    <input
                      type="datetime-local"
                      value={draft.when}
                      required
                      onChange={(e) => setDraft({ ...draft, when: e.target.value })}
                    />
                  </label>
                  <label>
                    Objet
                    <input
                      value={draft.subject}
                      required
                      maxLength={200}
                      onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                    />
                  </label>
                  <label>
                    Message pour {a.email}
                    <textarea
                      rows={7}
                      required
                      maxLength={5000}
                      value={draft.body}
                      onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                    />
                  </label>
                  <button className="button button-primary" disabled={busy}>
                    Programmer l’envoi
                  </button>
                </form>
              )}
            </article>
          );
        })}
      </div>
      <p role="status">{note}</p>
    </details>
  );
}
