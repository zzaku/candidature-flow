import { usePrepared } from './Automation';
import { Sessions, useSessions, post, fingerprint } from './Sessions';
import { Followup } from './Followup';
import { Versions } from './Versions';
import { letterIssue } from '../shared/review';
import { identity } from '../shared/identity';
import { validEmail, recruitmentEmail, siteUrl } from '../shared/contact';
import {
  AnswerBook,
  Permissions,
  SiteReview,
  type Review,
  useChromeClient,
  type ChromeBatch,
} from './Review';
import type { Choices } from '../shared/bpce';
import { posting, bpceId, bpceForm } from '../shared/posting';
import { combine, display, fields, keys, type FieldKey } from './lib/profile';
import { readBackup } from './lib/backup';
import { Search } from './Search';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Application, ApplicationStatus, AppConfig, CandidateProfile } from './types';
import { loadApplications, loadProfile, saveApplications, saveProfile } from './lib/storage';
import { createLocalLetter, makeEmailSubject } from './lib/letters';

type View = 'sessions' | 'search' | 'overview' | 'applications' | 'profile' | 'settings';
type Notice = { type: 'success' | 'error' | 'info'; text: string } | null;

const statusLabels: Record<ApplicationStatus, string> = {
  draft: 'À préparer',
  ready: 'Lettre prête',
  sent: 'Envoyée',
  to_complete: 'À compléter sur le site',
  interview: 'Entretien',
  replied: 'Réponse reçue',
  rejected: 'Sans suite',
};

const statusClasses: Record<ApplicationStatus, string> = {
  draft: 'status-draft',
  ready: 'status-ready',
  sent: 'status-sent',
  to_complete: 'status-complete',
  interview: 'status-ready',
  replied: 'status-replied',
  rejected: 'status-rejected',
};

function uid(): string {
  return crypto.randomUUID();
}

function newApplication(): Application {
  return {
    id: uid(),
    company: '',
    position: '',
    kind: 'offer',
    email: '',
    website: '',
    offerUrl: '',
    description: '',
    contactName: '',
    notes: '',
    status: 'draft',
    letter: '',
    emailSubject: '',
    createdAt: new Date().toISOString(),
  };
}

function greetingName(name: string): string {
  return name.trim().split(/\s+/)[0] || '';
}

function safeFilename(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9-_]/g, '_')
      .slice(0, 60) || 'document'
  );
}

function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function parseCsv(input: string): Partial<Application>[] {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const separator = lines[0].includes(';') ? ';' : ',';
  const parseLine = (line: string) => {
    const result: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const character = line[i];
      if (character === '"') {
        if (quoted && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else quoted = !quoted;
      } else if (character === separator && !quoted) {
        result.push(current.trim());
        current = '';
      } else current += character;
    }
    result.push(current.trim());
    return result;
  };
  const first = parseLine(lines[0]).map((value) => value.toLowerCase());
  const hasHeader = first.some((value) =>
    ['entreprise', 'company', 'poste', 'position', 'email', 'type'].includes(value),
  );
  const headers = hasHeader ? first : ['entreprise', 'poste', 'email', 'site', 'type', 'description', 'url'];
  const rows = hasHeader ? lines.slice(1) : lines;
  return rows
    .map((line) => {
      const columns = parseLine(line);
      const value = (names: string[]) => {
        const index = headers.findIndex((header) => names.includes(header));
        return index >= 0 ? (columns[index] ?? '') : '';
      };
      const kind: Application['kind'] = /spont/i.test(value(['type', 'kind', 'candidature']))
        ? 'spontaneous'
        : 'offer';
      return {
        ...newApplication(),
        company: value(['entreprise', 'company', 'societe', 'société']),
        position: value(['poste', 'position', 'intitule', 'intitulé', 'job']),
        email: value(['email', 'e-mail', 'mail']),
        website: value(['site', 'website', 'recrutement']),
        offerUrl: value(['url', 'lien', 'offre']),
        kind,
        description: value(['description', 'offre', 'missions']),
      };
    })
    .filter((item) => item.company);
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    briefcase: (
      <>
        <rect x="3" y="7" width="18" height="14" rx="2" />
        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path
          d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z"
          transform="translate(-1 -1)"
        />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 20 6v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6l8-3Z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 5 5" />
      </>
    ),
    arrow: (
      <>
        <path d="M5 12h14M13 6l6 6-6 6" />
      </>
    ),
    upload: (
      <>
        <path d="M12 16V4m-5 5 5-5 5 5" />
        <path d="M4 16v4h16v-4" />
      </>
    ),
    download: (
      <>
        <path d="M12 4v12m-5-5 5 5 5-5" />
        <path d="M4 20h16" />
      </>
    ),
    file: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M8 13h8M8 17h8" />
      </>
    ),
    spark: (
      <>
        <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
        <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" />
      </>
    ),
    mail: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    external: (
      <>
        <path d="M14 3h7v7M10 14 21 3" />
        <path d="M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    trash: (
      <>
        <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
      </>
    ),
    menu: (
      <>
        <path d="M4 6h16M4 12h16M4 18h16" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      className="icon"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.file}
    </svg>
  );
}

function App() {
  const chromeClient = useChromeClient();
  const [view, setView] = useState<View>('overview');
  const [profile, setProfile] = useState<CandidateProfile>(loadProfile);
  const [applications, setApplications] = useState<Application[]>(loadApplications);
  const prepared = usePrepared(setApplications);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeApplication, setActiveApplication] = useState<Application | null>(null);
  const [formApplication, setFormApplication] = useState<Application | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [query, setQuery] = useState('');
  const [visibleRows, showRows] = useState(100);
  const [filter, setFilter] = useState('all');
  const [notice, setNotice] = useState<Notice>(null);
  const [config, setConfig] = useState<AppConfig>({ aiReady: false, smtpReady: false });
  const [aiGenerating, setAiGenerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingCv, setPendingCv] = useState(true);
  const [cvUnknown, setCvUnknown] = useState(false);
  const [cvInfo, setCvInfo] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/cv', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async (r) => {
        if (r.status === 204) return;
        if (!r.ok || !r.headers.get('content-type')?.includes('application/pdf')) throw Error();
        const blob = await r.blob();
        if (!controller.signal.aborted) setCvFile(new File([blob], 'CV.pdf', { type: 'application/pdf' }));
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setCvUnknown(true);
          setCvInfo('Restauration impossible. Vérifie le serveur.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPendingCv(false);
      });
    return () => controller.abort();
  }, []);
  const [proposal, setProposal] = useState<CandidateProfile | null>(null);
  const [selection, setSelection] = useState<FieldKey[]>([]);
  const [previous, setPrevious] = useState<CandidateProfile | null>(null);
  useEffect(() => {
    const marker = 'candidature-flow.recovered.v1';
    const ctrl = new AbortController();
    async function restore() {
      try {
        if (localStorage.getItem(marker)) return;
        const r = await fetch('/api/profile/recover', { method: 'POST', signal: ctrl.signal });
        if (r.status === 204) return;
        if (!r.ok) throw Error();
        const saved: CandidateProfile = await r.json();
        if (ctrl.signal.aborted) return;
        const current = loadProfile();
        const merged = combine(current, saved);
        saveProfile(merged);
        setProfile(merged);
        localStorage.setItem(marker, '1');
        setCvInfo('Ancien profil récupéré. Tes saisies ont été conservées.');
      } catch {
        if (!ctrl.signal.aborted)
          setCvInfo('Récupération du profil indisponible. Recharge la page pour réessayer.');
      }
    }
    void restore();
    return () => ctrl.abort();
  }, []);
  const suggested = proposal ? combine(profile, proposal, keys) : profile;
  const changes = keys.filter((k) => display(profile[k]) !== display(suggested[k]));
  const cvPanel = (
    <section
      className="panel cv-banner"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void changeCv(f);
      }}
    >
      <div className="cv-copy">
        <strong>
          {pendingCv
            ? 'Vérification du CV…'
            : cvFile
              ? 'CV enregistré'
              : cvUnknown
                ? 'État du CV indisponible'
                : 'Aucun CV importé'}
        </strong>
        {cvFile ? (
          <a className="file-selected" href="/api/cv" download="CV.pdf">
            Télécharger le CV · {Math.ceil(cvFile.size / 1024)} Ko
          </a>
        ) : (
          <small>Choisis ou dépose un PDF ici · 10 Mio maximum</small>
        )}
        {cvInfo && <small role="status">{cvInfo}</small>}
      </div>
      <label className="button button-outline cv-picker">
        {cvFile ? 'Remplacer le PDF' : 'Importer mon CV PDF'}
        <input
          aria-label="Importer mon CV PDF"
          type="file"
          accept=".pdf,application/pdf"
          disabled={pendingCv}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void changeCv(f);
          }}
        />
      </label>
      {view === 'profile' && cvFile && (
        <>
          <button className="button button-outline" disabled={pendingCv} onClick={() => void changeCv(null)}>
            Retirer le CV
          </button>
          {cvFile && (
            <button
              className="button button-soft"
              disabled={pendingCv}
              onClick={async () => {
                if (
                  !confirm(
                    'Transmettre ton PDF à Claude pour comparer le CV à ton profil ? Tu pourras vérifier les changements avant de les appliquer.',
                  )
                )
                  return;
                setPendingCv(true);
                try {
                  const r = await fetch('/api/advice', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{"cv":true}',
                  });
                  const data = await r.json();
                  if (!r.ok) throw Error();
                  const incoming: CandidateProfile = data.profile;
                  const merged = combine(profile, incoming);
                  setSelection(keys.filter((k) => display(merged[k]) !== display(profile[k])));
                  setProposal(incoming);
                } catch {
                  setCvInfo('Extraction impossible. Vérifie la configuration et le PDF.');
                } finally {
                  setPendingCv(false);
                }
              }}
            >
              Compléter avec mon CV et Claude
            </button>
          )}
        </>
      )}
      {previous && view === 'profile' && (
        <button
          className="button button-outline"
          onClick={() => {
            setProfile(previous);
            setPrevious(null);
            setCvInfo('Modification annulée.');
          }}
        >
          Annuler la fusion
        </button>
      )}
    </section>
  );
  async function changeCv(file: File | null) {
    if (pendingCv) return;
    setPendingCv(true);
    try {
      if (file && file.size > 10485760) throw Error('Le maximum est de 10 Mio.');
      const data = new FormData();
      if (file) data.append('cv', file);
      const r = await fetch('/api/cv', {
        method: file ? 'POST' : 'DELETE',
        body: file ? data : undefined,
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) throw Error((await r.json()).error);
      setCvUnknown(false);
      setCvFile(file);
      setCvInfo(file ? 'CV enregistré sur cet appareil.' : 'CV supprimé.');
    } catch (e) {
      setCvInfo(e instanceof Error ? e.message : 'Import impossible.');
    } finally {
      setPendingCv(false);
    }
  }

  useEffect(() => {
    try {
      saveProfile(profile);
    } catch {
      setNotice({ type: 'error', text: 'Profil non enregistré. Vérifie le stockage du navigateur.' });
    }
  }, [profile]);

  useEffect(() => {
    try {
      saveApplications(applications);
      if (prepared.current) localStorage.setItem('flow.prepared', String(prepared.current));
    } catch {
      setNotice({ type: 'error', text: 'Stockage saturé. Exporte une sauvegarde.' });
    }
  }, [applications]);

  useEffect(() => {
    fetch('/api/config')
      .then((response) => (response.ok ? (response.json() as Promise<AppConfig>) : null))
      .then((value) => {
        if (value) setConfig(value);
      })
      .catch(() => undefined);
  }, [view]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const filteredApplications = useMemo(
    () =>
      applications.filter((item) => {
        const matchesText = `${item.company} ${item.position} ${item.email}`
          .toLowerCase()
          .includes(query.toLowerCase());
        const matchesFilter = filter === 'all' || item.status === filter || item.kind === filter;
        return matchesText && matchesFilter;
      }),
    [applications, filter, query],
  );

  const selectedApplications = applications.filter((item) => selectedIds.includes(item.id));
  const readyCount = applications.filter((item) => item.status === 'ready').length;
  const sentCount = applications.filter(
    (item) => ['sent', 'replied', 'interview', 'rejected'].includes(item.status) || item.sentAt,
  ).length;
  const replyCount = applications.filter((item) =>
    ['replied', 'interview', 'rejected'].includes(item.status),
  ).length;
  const responseRate = sentCount ? Math.round((replyCount / sentCount) * 100) : 0;

  function updateApplication(id: string, patch: Partial<Application>): void {
    setApplications((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    setActiveApplication((current) => (current?.id === id ? { ...current, ...patch } : current));
    setFormApplication((current) => (current?.id === id ? { ...current, ...patch } : current));
  }

  function addApplication(): void {
    setFormApplication(newApplication());
  }

  function saveApplicationForm(): void {
    if (!formApplication?.company.trim()) {
      setNotice({ type: 'error', text: 'Indique au moins le nom de l’entreprise.' });
      return;
    }
    if (formApplication.kind === 'spontaneous' && !validEmail(formApplication.email)) {
      setNotice({ type: 'error', text: 'Ajoute une adresse de recrutement valide.' });
      return;
    }
    const exists = applications.some((item) => item.id === formApplication.id);
    setApplications((current) =>
      exists
        ? current.map((item) => (item.id === formApplication.id ? formApplication : item))
        : [formApplication, ...current],
    );
    setFormApplication(null);
    setNotice({ type: 'success', text: 'Candidature enregistrée.' });
  }

  function importCsv(): void {
    const parsed = parseCsv(csvText);
    if (!parsed.length) {
      setNotice({ type: 'error', text: 'Aucune ligne exploitable. Vérifie le format CSV.' });
      return;
    }
    const existing = new Set(
      applications.map((item) => `${item.company.toLowerCase()}|${item.position.toLowerCase()}`),
    );
    const fresh = parsed.filter((item) => {
      const key = `${(item.company ?? '').toLowerCase()}|${(item.position ?? '').toLowerCase()}`;
      if (existing.has(key)) return false;
      existing.add(key);
      return true;
    }) as Application[];
    setApplications((current) => [...fresh, ...current]);
    setShowImport(false);
    setCsvText('');
    setNotice({
      type: 'success',
      text: `${fresh.length} candidature(s) importée(s).${fresh.length !== parsed.length ? ` ${parsed.length - fresh.length} exclusion(s) · détails dans Sessions.` : ''}`,
    });
  }

  async function generateOne(application: Application): Promise<Application> {
    if (application.letter && !confirm('Remplacer la lettre et ses corrections ?')) return application;
    if (
      config.aiReady &&
      confirm('Transmettre le profil et le dossier à Claude ? Annuler utilise le modèle local.')
    )
      try {
        const response = await fetch('/api/generate-letter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidate: profile, application }),
        });
        if (response.ok) {
          const result = (await response.json()) as { letter: string; source: string };
          return {
            ...application,
            letter: result.letter,
            letterSource: 'Claude · faits à relire',
            emailSubject: makeEmailSubject(application),
            status: 'ready',
          };
        }
      } catch {
        // Mode local disponible sans serveur IA.
      }
    return {
      ...application,
      letter: createLocalLetter(profile, application),
      letterSource: 'Modèle local · IA indisponible ou non sollicitée',
      emailSubject: makeEmailSubject(application),
      status: 'ready',
    };
  }

  async function generateSelected(batchTargets?: Application[]): Promise<void> {
    const targets =
      batchTargets ??
      (selectedApplications.length
        ? selectedApplications.filter(
            (a) => !a.sentAt && !['sent', 'replied', 'interview', 'rejected'].includes(a.status),
          )
        : applications.filter((item) => item.status === 'draft'));
    if (!targets.length) {
      setNotice({ type: 'info', text: 'Sélectionne des candidatures à préparer ou ajoute une entreprise.' });
      return;
    }
    const drafts = targets.filter((t) => !t.letter.trim());
    if (!drafts.length) {
      setNotice({
        type: 'info',
        text: 'Lettres existantes conservées. Pour régénérer, ouvre chaque dossier.',
      });
      return;
    }
    const ai =
      config.aiReady &&
      confirm(
        'Transmettre le profil et les offres retenues à Claude pour les lettres ? Annuler utilise le modèle local.',
      );
    setAiGenerating(true);
    try {
      await post('/api/prepare', { id: crypto.randomUUID(), profile, items: drafts, ai });
      setNotice({
        type: 'success',
        text: drafts.length + ' lettre(s) en préparation sur le serveur. Suivi dans Sessions.',
      });
      setView('applications');
    } catch (e) {
      setNotice({ type: 'error', text: e instanceof Error ? e.message : 'Préparation impossible.' });
    } finally {
      setAiGenerating(false);
    }
  }

  function openMailDraft(application: Application): void {
    if (!application.email) {
      setNotice({ type: 'error', text: 'Ajoute une adresse e-mail ou utilise le formulaire du site.' });
      return;
    }
    const subject = application.emailSubject || makeEmailSubject(application);
    const body = `Madame, Monsieur,\n\nJe vous adresse ma candidature pour le poste de ${application.position || 'votre prochaine opportunité'}. Vous trouverez mon CV en pièce jointe. Ma lettre de motivation personnalisée est prête et peut être jointe après export.\n\nJe reste à votre disposition pour tout échange.\n\nCordialement,\n${profile.name}\n${profile.phone}`;
    const url = `mailto:${encodeURIComponent(application.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.location.href = url;
    setNotice({
      type: 'info',
      text: 'Brouillon ouvert dans ta messagerie. Ajoute les pièces jointes avant l’envoi.',
    });
  }

  const [schedule, setSchedule] = useState('');
  const session = useSessions(profile, applications, setApplications);
  const { queue } = session;
  useEffect(() => {
    if (!queue.length) return;
    setApplications((current) => {
      let changed = false;
      const next = current.map((item) => {
        const sent = queue.find(
          (q) =>
            q.application === item.id &&
            ['envoyé', 'accepté SMTP', 'confirmé web', 'confirmé manuellement'].includes(q.state),
        );
        if (!sent || item.sentAt || item.status !== 'ready') return item;
        changed = true;
        return { ...item, status: 'sent' as const, sentAt: new Date(sent.updated).toISOString() };
      });
      return changed ? next : current;
    });
  }, [queue]);
  type Contact = {
    uuid?: string;
    email: string;
    apply: string;
    closed: boolean;
    auto?: boolean;
    failed?: boolean;
  };
  const [permissionEpoch, refreshPermissions] = useState(0);
  const [review, setReview] = useState<Review>();
  function changed() {
    setContacts({});
    refreshPermissions((n) => n + 1);
    fetch('/api/config')
      .then((r) => r.json())
      .then(setConfig)
      .catch(() => {});
  }
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [webBusy, setWebBusy] = useState('');

  const links = JSON.stringify([
    ...new Set(
      applications
        .filter((i) => !i.manual && !i.sentAt && i.status !== 'sent' && posting(i.offerUrl))
        .map((i) => i.offerUrl),
    ),
  ]);
  useEffect(() => {
    let cancel = false;
    const urls: string[] = JSON.parse(links);
    async function work() {
      while (!cancel && urls.length) {
        const link = urls.shift()!;
        if (contacts[link]) continue;
        let info: Contact;
        try {
          const r = await fetch('/api/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ link }),
          });
          if (!r.ok) throw Error();
          info = await r.json();
        } catch {
          info = { email: '', apply: '', closed: false, failed: true };
        }
        if (cancel) return;
        setContacts((c) => ({ ...c, [link]: info }));
      }
    }
    for (let i = 0; i < 3; i++) void work();
    return () => {
      cancel = true;
    };
  }, [links, permissionEpoch]);
  useEffect(() => {
    const enrich = (a: Application) => {
      if (
        selectedIds.includes(a.id) ||
        queue.some((q) => q.application === a.id && q.mode !== 'simulation') ||
        a.manual ||
        (a.status === 'ready' && a.detectedEmail) ||
        a.email ||
        a.sentAt ||
        a.emailOptOut
      )
        return a;
      const email = contacts[a.offerUrl]?.email || recruitmentEmail(a.description);
      return email && email.toLowerCase() !== profile.email.trim().toLowerCase()
        ? { ...a, email, detectedEmail: email }
        : a;
    };
    setApplications((current) => {
      const next = current.map(enrich);
      return next.some((v, i) => v !== current[i]) ? next : current;
    });
    setActiveApplication((a) => (a ? enrich(a) : a));
  }, [contacts, links, profile.email, applications.length, selectedIds, queue]);
  const pendingMail = (a: Application) =>
    queue.find(
      (q) =>
        q.application === a.id &&
        q.mode !== 'simulation' &&
        [
          'attente',
          'prêt',
          'préparation',
          'envoi engagé',
          'prérempli',
          'intervention',
          'incertain',
          'accepté SMTP',
          'confirmé web',
          'confirmé manuellement',
          'envoyé',
        ].includes(q.state),
    );
  const ready = (a: Application) =>
    !a.manual &&
    !pendingMail(a) &&
    a.status === 'ready' &&
    !!a.letter.trim() &&
    !a.sentAt &&
    !contacts[a.offerUrl]?.closed;
  const byMail = (a: Application) => ready(a) && !a.emailOptOut && validEmail(a.email);
  const mailTargets = selectedApplications.filter(byMail);
  const siteReady = (a: Application) =>
    a.kind === 'offer' &&
    !!siteUrl(a) &&
    !pendingMail(a) &&
    !a.sentAt &&
    a.status === 'ready' &&
    !!a.letter.trim() &&
    !byMail(a);
  const sites = selectedApplications.filter(siteReady);
  const [resume, enableResume] = useState(false);
  const [autoBatch, setAutoBatch] = useState(false);
  const [parallelism, setParallelism] = useState(2);
  const webTargets = sites;
  const filteredSites = filteredApplications.filter(siteReady).slice(0, 2000);
  const authorized = webTargets.filter((a) => !a.manual && !bpceId(a.offerUrl) && contacts[a.offerUrl]?.auto);
  const needsSiteReview = (a: Application) =>
    !!bpceId(a.offerUrl) ||
    (!!chromeClient && posting(a.offerUrl)?.api.startsWith('https://api.smartrecruiters.com/'));
  const requiresReview = webTargets.some(needsSiteReview);
  useEffect(() => setAutoBatch(false), [selectedIds]);
  async function checkSites(targets: Application[], automatic = false, forceReview = false) {
    if (webBusy || !targets.length) return;
    setWebBusy(targets[0].id);
    try {
      const revision = await session.save();
      const data: Review = await post('/api/preflight', { ids: targets.map((a) => a.id), revision });
      if (data.results.length !== targets.length) throw Error('Sélection à actualiser.');
      if (
        forceReview ||
        data.missing.length ||
        data.results.some((r) => !r.eligible || r.urls.length) ||
        targets.some((a) => a.manual || needsSiteReview(a))
      ) {
        setActiveApplication(null);
        setReview({ ...data, targets, revision });
      } else
        await startBatch(
          targets,
          automatic
            ? targets
                .filter(
                  (a) => contacts[a.offerUrl]?.auto && data.results.some((r) => r.id === a.id && r.auto),
                )
                .map((a) => a.id)
            : [],
        );
    } catch (e) {
      setNotice({ type: 'error', text: (e as Error).message });
    } finally {
      setWebBusy('');
    }
  }
  async function startBatch(
    targets: Application[],
    automated: string[],
    bpce?: { requestId: string; choices: Choices },
    chrome?: ChromeBatch,
    reuseNotice = false,
  ) {
    const automatic = new Set(automated);
    if (!targets.length) return;
    if (!cvFile || !profile.name.trim() || !validEmail(profile.email)) {
      setNotice({ type: 'error', text: 'Vérifie ton nom, ton e-mail et ton CV avant de commencer.' });
      return;
    }
    const chosen = targets;
    const parallel = Math.min(chosen.length, parallelism);
    const description = chosen
      .map(
        (a) =>
          a.company +
          ' — ' +
          a.position +
          ' · ' +
          new URL(a.offerUrl).hostname +
          (chrome?.targets.has(a.id) ? (chrome.fallback ? ' · extension en secours' : ' · mon Chrome') : '') +
          (automatic.has(a.id) ? ' (envoi automatique)' : ' (validation finale manuelle)'),
      )
      .join('\n');
    if (
      !confirm(
        'Lancer le traitement de ' +
          chosen.length +
          ' dossier(s), jusqu’à ' +
          parallel +
          ' à la fois ?\nLes sites pourront recevoir tes coordonnées, ton CV et chaque lettre dès le préremplissage et le passage aux étapes suivantes.\n' +
          (reuseNotice
            ? 'SmartRecruiters · réutiliser ton accord explicite pour la même notice obligatoire du même employeur dans ce lot.\n'
            : '') +
          (resume && chosen.some((a) => chrome?.fallback || !chrome?.targets.has(a.id))
            ? 'Dans les sessions isolées, en cas de blocage, le préremplissage pourra reprendre une fois sur la nouvelle étape pendant 60 secondes.\n'
            : '') +
          (bpce
            ? 'BPCE · ' +
              bpce.choices.title +
              ' · traitement de la candidature accepté · autres offres ' +
              (bpce.choices.future ? 'acceptées' : 'refusées') +
              '.\n'
            : '') +
          description,
      )
    )
      return;
    setWebBusy(chosen[0].id);
    try {
      const revision = await session.save();
      const result = await post('/api/queue', {
        requestId: bpce?.requestId ?? crypto.randomUUID(),
        mode: 'web',
        parallelism: parallel,
        profile,
        revision,
        approved: true,
        start: Date.now(),
        digest: await fingerprint(cvFile),
        items: chosen.map((a) => ({
          id: a.id,
          company: a.company,
          kind: a.kind,
          candidateName: profile.name,
          url: a.offerUrl,
          letter: a.letter,
          resume: resume && (!!chrome?.fallback || !chrome?.targets.has(a.id)),
          auto: automatic.has(a.id),
          reuseNotice: reuseNotice && automatic.has(a.id),
          chrome: chrome?.targets.has(a.id)
            ? { fallback: chrome.fallback, client: chrome.client, target: chrome.targets.get(a.id) }
            : undefined,
          bpce: automatic.has(a.id) && bpceForm(a.offerUrl) ? bpce?.choices : undefined,
        })),
      });
      setActiveApplication(null);
      setView('sessions');
      setNotice({
        type: 'info',
        text: result.count + ' dossier(s) en attente. Consulte les motifs dans Sessions.',
      });
    } catch (e) {
      setNotice({ type: 'error', text: e instanceof Error ? e.message : 'Campagne impossible.' });
    } finally {
      setWebBusy('');
      setAutoBatch(false);
    }
  }
  // A shortcut from the extension can only open the standard review. It cannot
  // supply a dossier, choose an employer or start a campaign on its own.
  useEffect(() => {
    function reviewTab(event: Event) {
      if (webBusy || review || !chromeClient) return;
      const link = (event as CustomEvent).detail;
      if (typeof link !== 'string') return;
      setView('applications');
      if (!link) return;
      const ref = posting(link);
      const matches = applications.filter((a) => {
        const job = posting(a.offerUrl);
        if (!job) return false;
        if (ref) return ref.api === job.api;
        const uuid = contacts[a.offerUrl]?.uuid;
        if (!uuid || !job.api.startsWith('https://api.smartrecruiters.com/')) return false;
        const company = new URL(a.offerUrl).pathname.split('/')[1];
        const target =
          'https://jobs.smartrecruiters.com/oneclick-ui/company/' + company + '/publication/' + uuid;
        return link === target || link === target + '?dcr_ci=' + company;
      });
      if (matches.length !== 1 || !siteReady(matches[0])) {
        setNotice({
          type: 'info',
          text: 'Aucun dossier unique prêt pour cette page. Vérifie tes candidatures et les tentatives dans Sessions.',
        });
        return;
      }
      setSelectedIds([matches[0].id]);
      void checkSites(matches, false, true);
    }
    window.addEventListener('flowReview', reviewTab);
    return () => window.removeEventListener('flowReview', reviewTab);
  });
  function applyWeb(a: Application, auto = false) {
    if (a.kind === 'offer' && posting(a.offerUrl) && (siteReady(a) || ready(a))) return checkSites([a], auto);
    const link = siteUrl(a);
    if (link) window.open(link, '_blank', 'noopener,noreferrer');
  }
  function actions(a: Application, detail = false) {
    const link = siteUrl(a);
    const info = contacts[a.offerUrl];
    const assisted =
      a.kind === 'offer' &&
      (siteReady(a) || ready(a)) &&
      posting(link) &&
      cvFile &&
      profile.name.trim() &&
      profile.email;
    if (a.sentAt || ['sent', 'replied', 'interview', 'rejected'].includes(a.status)) return null;
    const pending = pendingMail(a);
    if (pending)
      return (
        <small>
          {pending.mode} · {pending.state} · Sessions
        </small>
      );
    if (info?.closed) return <small>Offre indisponible · vérifie le site</small>;
    return (
      <div className="send-actions">
        {detail && posting(link) && !bpceId(link) && info?.auto === false && (
          <small>Vérifie le site pour autoriser son préremplissage.</small>
        )}
        {byMail(a) && (
          <button
            className="button button-primary"
            disabled={sending}
            onClick={() => sendSelected(true, [a])}
          >
            Envoyer par e-mail
          </button>
        )}
        {link && (
          <button className="button button-soft" disabled={!!webBusy} onClick={() => applyWeb(a)}>
            {webBusy === a.id
              ? 'Ouverture…'
              : assisted
                ? info?.auto
                  ? 'Postuler sur le site'
                  : 'Vérifier le site'
                : 'Ouvrir le site'}
          </button>
        )}
        {!link && !validEmail(a.email) && (
          <button className="button button-outline" onClick={() => setActiveApplication(a)}>
            Ajouter un contact
          </button>
        )}
        {detail && assisted && !needsSiteReview(a) && info?.auto && (
          <button className="button button-primary" disabled={!!webBusy} onClick={() => applyWeb(a, true)}>
            Autoriser l’envoi automatique sur ce site
          </button>
        )}
        {detail && link && (
          <a href={info?.apply || link} target="_blank" rel="noreferrer">
            Lien direct vers le site
          </a>
        )}
        {detail && link && !validEmail(a.email) && (
          <small>
            {info?.failed
              ? 'Adresse non vérifiée.'
              : posting(link) && !info
                ? 'Vérification du contact…'
                : 'Aucune adresse de recrutement trouvée.'}{' '}
            {assisted
              ? bpceForm(link)
                ? 'Choisis l’envoi automatique et réponds aux deux notices dans la vérification du site.'
                : bpceId(link)
                  ? 'Oracle demande une identification dans Chrome.'
                  : 'Chrome tentera de remplir les champs et de joindre tes PDF. Vérifie puis valide sur le site.'
              : 'Le lien ouvre le site sans envoyer de candidature.'}
          </small>
        )}
        {detail && a.detectedEmail === a.email && a.email && (
          <small>Adresse trouvée dans l’annonce · vérifie le destinataire.</small>
        )}
      </div>
    );
  }
  async function sendSelected(real: boolean, targets = mailTargets) {
    const problem = !cvFile
      ? 'Ajoute ton CV PDF dans Mon profil.'
      : !profile.name.trim()
        ? 'Renseigne ton nom dans Mon profil.'
        : real && !config.smtpReady
          ? 'Configure la messagerie SMTP.'
          : !targets.length
            ? 'Aucun dossier prêt avec une adresse de recrutement.'
            : null;
    if (problem || !cvFile) {
      setActiveApplication(null);
      setNotice({ type: 'error', text: problem || 'CV manquant.' });
      return;
    }
    if (real && targets.some((a) => letterIssue(a))) {
      setNotice({
        type: 'error',
        text:
          'Lettre à corriger · ' +
          targets
            .filter((a) => letterIssue(a))
            .map((a) => a.company + ' (' + letterIssue(a) + ')')
            .join(', '),
      });
      return;
    }
    if (
      real &&
      !window.confirm(
        'Activer l’envoi SMTP automatique ' +
          (schedule || 'maintenant') +
          ' avec le CV et les lettres relues ? Je confirme que chaque destinataire accepte explicitement ce type de candidature et que les faits sont exacts.\n' +
          targets.map((i) => i.company + ' — ' + i.email).join('\n'),
      )
    )
      return;
    setActiveApplication(null);
    setSending(true);
    try {
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', await cvFile.arrayBuffer())),
      )
        .map((n) => n.toString(16).padStart(2, '0'))
        .join('');
      const items = targets.map((t) => ({
        id: t.id,
        to: t.email.trim(),
        kind: t.kind,
        url: t.offerUrl,
        validated: real,
        company: t.company,
        subject: t.emailSubject || makeEmailSubject(t),
        candidateName: profile.name,
        letter: t.letter,
        body: [
          'Madame, Monsieur,',
          (t.kind === 'spontaneous'
            ? 'Je vous adresse ma candidature spontanée pour '
            : 'Je vous adresse ma candidature pour ') +
            (t.position || 'un poste adapté à mon profil') +
            '. Vous trouverez mon CV et ma lettre en pièces jointes.',
          'Cordialement,',
          profile.name,
          profile.phone,
        ].join('\n\n'),
      }));
      const response = await fetch('/api/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          profile,
          revision: real ? await session.save() : undefined,
          requestId: crypto.randomUUID(),
          digest,
          mode: real ? 'smtp' : 'simulation',
          approved: real,
          start: schedule ? new Date(schedule).getTime() : Date.now(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setNotice({
        type: 'success',
        text:
          data.count +
          ' en attente · ' +
          (items.length - data.count) +
          ' exclusion(s) · détails dans Sessions.',
      });
      if (real) setSelectedIds((ids) => ids.filter((id) => !targets.some((t) => t.id === id)));
    } catch (e) {
      setNotice({ type: 'error', text: e instanceof Error ? e.message : 'Campagne impossible.' });
    } finally {
      setSending(false);
    }
  }

  function exportProfile(): void {
    downloadText('profil-candidat-candidature-flow.json', JSON.stringify(profile, null, 2));
    setNotice({ type: 'success', text: 'Profil exporté pour l’extension Chrome.' });
  }

  function exportLetter(application: Application): void {
    if (!application.letter) {
      setNotice({ type: 'error', text: 'Génère d’abord une lettre pour cette candidature.' });
      return;
    }
    void fetch('/api/letter.pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: profile.name, letter: application.letter }),
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Lettre_' + safeFilename(application.company) + '.pdf';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      })
      .catch(() => {
        downloadText('Lettre_' + safeFilename(application.company) + '.txt', application.letter);
      });
  }

  function updateProfile<K extends keyof CandidateProfile>(field: K, value: CandidateProfile[K]): void {
    setProfile((current) => ({ ...current, [field]: value }));
  }

  function toggleSelected(id: string): void {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  function toggleAllVisible(): void {
    const visibleIds = filteredApplications.slice(0, visibleRows).map((item) => item.id);
    const allSelected = visibleIds.every((id) => selectedIds.includes(id));
    setSelectedIds((current) =>
      allSelected
        ? current.filter((id) => !visibleIds.includes(id))
        : [...new Set([...current, ...visibleIds])],
    );
  }

  function deleteSelected(): void {
    if (!selectedIds.length || !window.confirm(`Supprimer ${selectedIds.length} candidature(s) ?`)) return;
    setApplications((current) => current.filter((item) => !selectedIds.includes(item.id)));
    setSelectedIds([]);
    setActiveApplication(null);
    setNotice({ type: 'success', text: 'Candidatures supprimées.' });
  }

  const openCount = applications.filter((item) =>
    ['draft', 'ready', 'to_complete'].includes(item.status),
  ).length;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <div className="brand-mark">
            <span></span>
            <span></span>
            <span></span>
          </div>
          <div>
            <strong>
              candidature<span>flow</span>
            </strong>
            <small>PERSONAL CAREER DESK</small>
          </div>
        </div>
        <div className="sidebar-caption">ESPACE DE TRAVAIL</div>
        <nav className="main-nav">
          <button
            className={view === 'overview' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('overview');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="grid" />
            Vue d’ensemble
          </button>
          <button
            className={view === 'applications' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('applications');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="briefcase" />
            Mes candidatures<span className="nav-count">{applications.length}</span>
          </button>
          <button
            className={view === 'sessions' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('sessions');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="file" />
            Sessions
          </button>
          <button
            className={view === 'search' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('search');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="search" />
            Recherche
          </button>
          <button
            className={view === 'profile' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('profile');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="user" />
            Mon profil
          </button>
          <button
            className={view === 'settings' ? 'nav-item active' : 'nav-item'}
            onClick={() => {
              setView('settings');
              setMobileNavOpen(false);
            }}
          >
            <Icon name="settings" />
            Configuration
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <div className="tip-icon">
              <Icon name="spark" />
            </div>
            <strong>Une candidature, une vraie raison.</strong>
            <p>Personnalise chaque message. La qualité reste le meilleur accélérateur.</p>
          </div>
          <div className="user-mini">
            <div className="avatar">
              {profile.name
                .split(' ')
                .map((part) => part[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </div>
            <div className="user-mini-info">
              <strong>{profile.name}</strong>
              <span>{profile.city}</span>
            </div>
            <span className="online-dot"></span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu"
            onClick={() => setMobileNavOpen((value) => !value)}
            aria-label="Ouvrir le menu"
          >
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">
            <span>Espace candidat</span>
            <i>/</i>
            <strong>
              {view === 'sessions'
                ? 'Sessions'
                : view === 'search'
                  ? 'Recherche'
                  : view === 'overview'
                    ? 'Vue d’ensemble'
                    : view === 'applications'
                      ? 'Mes candidatures'
                      : view === 'profile'
                        ? 'Mon profil'
                        : 'Configuration'}
            </strong>
          </div>
          <div className="topbar-right">
            <div className={`connection-pill ${config.aiReady ? 'connected' : ''}`}>
              <span></span>
              {config.aiReady ? 'Claude configuré' : 'Mode local'}
            </div>
            <button className="top-avatar" onClick={() => setView('profile')}>
              {profile.name
                .split(' ')
                .map((part) => part[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </button>
          </div>
        </header>

        <div className="page-content">
          {notice && (
            <div className={`notice notice-${notice.type}`}>
              <span>{notice.text}</span>
              <button onClick={() => setNotice(null)} aria-label="Fermer">
                <Icon name="close" />
              </button>
            </div>
          )}

          {session.issue && view !== 'sessions' && (
            <div className="notice notice-error">
              {session.issue}{' '}
              <button className="button button-soft" onClick={() => setView('sessions')}>
                Voir les copies
              </button>
            </div>
          )}
          {review && (
            <SiteReview
              review={review}
              close={() => setReview(undefined)}
              launch={startBatch}
              changed={changed}
              mark={(id) => updateApplication(id, { status: 'sent', sentAt: new Date().toISOString() })}
            />
          )}
          {view === 'sessions' && (
            <Sessions
              session={session}
              config={config}
              cv={!!cvFile}
              restore={(p, a) => {
                saveProfile(p);
                saveApplications(a);
                location.reload();
              }}
            />
          )}
          {view === 'search' && (
            <Search
              save={session.save}
              prepare={(rows) => {
                if (aiGenerating) return;
                const batch = rows.map((e) => ({
                  ...newApplication(),
                  company: e.company,
                  kind: 'spontaneous' as const,
                  detectedEmail: e.email,
                  website: e.website,
                  email: e.email,
                  description: e.description,
                  position: profile.headline.slice(0, 160),
                  notes: 'Source : ' + e.website,
                }));
                setApplications((old) => [...batch, ...old]);
                setView('applications');
                setFilter('all');
                setQuery('');
                setSelectedIds(batch.map((a) => a.id));
                void generateSelected(batch);
              }}
              cvPanel={cvPanel}
              cv={cvFile}
              pending={pendingCv}
              aiReady={config.aiReady}
              profile={profile}
              items={applications}
              add={(jobs) => {
                const next: Application[] = [
                  ...jobs
                    .filter(
                      (job) => !applications.some((a) => identity(a.offerUrl) === identity(job.offerUrl)),
                    )
                    .map((job) => ({
                      source: job.source,
                      city: job.city,
                      ...newApplication(),
                      company: job.company,
                      position: job.position,
                      kind: 'offer' as const,
                      manual: job.manual,
                      reference: job.reference,
                      deadline: job.deadline,
                      offerUrl: job.offerUrl,
                      description: job.description.slice(0, 7000),
                    })),
                  ...applications,
                ];
                try {
                  saveApplications(next);
                } catch {
                  return false;
                }
                setApplications(next);
                return true;
              }}
            />
          )}
          {view === 'overview' && (
            <>
              <section className="welcome-row">
                <div>
                  <div className="eyebrow">TON ESPACE DE RECHERCHE</div>
                  <h1>
                    Bonjour {greetingName(profile.name)} <span className="wave">✳</span>
                  </h1>
                  <p>
                    Centralise tes démarches, prépare des candidatures ciblées et garde le contrôle sur chaque
                    envoi.
                  </p>
                </div>
                <button className="button button-primary" onClick={addApplication}>
                  <Icon name="plus" />
                  Nouvelle candidature
                </button>
              </section>

              <section className="hero-panel">
                <div className="hero-copy">
                  <span className="hero-kicker">
                    <Icon name="spark" /> TON PROCHAIN POSTE COMMENCE ICI
                  </span>
                  <h2>
                    Moins de tâches répétitives.
                    <br />
                    <em>Plus de candidatures pertinentes.</em>
                  </h2>
                  <p>
                    Prépare plusieurs dossiers à la fois, adapte chaque lettre au poste et suis tes démarches
                    depuis un seul endroit.
                  </p>
                  <div className="hero-actions">
                    <button className="button button-light" onClick={() => setView('applications')}>
                      Voir mes candidatures <Icon name="arrow" />
                    </button>
                    <button className="button button-ghost" onClick={() => setShowImport(true)}>
                      <Icon name="upload" />
                      Importer une liste
                    </button>
                  </div>
                </div>
                <div className="hero-visual">
                  <div className="orbit orbit-one"></div>
                  <div className="orbit orbit-two"></div>
                  <div className="hero-document">
                    <div className="doc-top">
                      <div className="doc-dot"></div>
                      <div className="doc-dot"></div>
                      <div className="doc-dot"></div>
                      <span>APPLICATION / 026</span>
                    </div>
                    <div className="doc-lines">
                      <b></b>
                      <i></i>
                      <i></i>
                      <i></i>
                      <i></i>
                    </div>
                    <div className="doc-seal">
                      <Icon name="check" />
                    </div>
                  </div>
                  <div className="floating-card">
                    <span className="floating-icon">
                      <Icon name="spark" />
                    </span>
                    <div>
                      <strong>Lettre personnalisée</strong>
                      <small>Prête pour relecture</small>
                    </div>
                    <span className="floating-check">
                      <Icon name="check" />
                    </span>
                  </div>
                  <div className="hero-orb"></div>
                </div>
              </section>

              <Followup
                applications={applications}
                profile={profile}
                session={session}
                update={updateApplication}
                cv={cvFile}
                smtp={config.smtpReady}
              />
              <section className="stats-grid">
                <StatCard
                  label="Candidatures suivies"
                  value={String(applications.length).padStart(2, '0')}
                  detail="Toutes entreprises confondues"
                  icon="briefcase"
                  tone="blue"
                />
                <StatCard
                  label="Lettres prêtes"
                  value={String(readyCount).padStart(2, '0')}
                  detail="Lettres générées et à relire"
                  icon="file"
                  tone="violet"
                />
                <StatCard
                  label="Candidatures envoyées"
                  value={String(sentCount).padStart(2, '0')}
                  detail={`${openCount} démarches en cours`}
                  icon="mail"
                  tone="green"
                />
                <StatCard
                  label="Taux de réponse"
                  value={`${responseRate}%`}
                  detail={`${replyCount} réponse(s) reçue(s)`}
                  icon="arrow"
                  tone="orange"
                />
              </section>

              <section className="content-grid">
                <div className="panel recent-panel">
                  <div className="panel-heading">
                    <div>
                      <h3>Activité récente</h3>
                      <p>Les dernières candidatures ajoutées à ton espace</p>
                    </div>
                    <button className="text-button" onClick={() => setView('applications')}>
                      Tout voir <Icon name="arrow" />
                    </button>
                  </div>
                  {applications.length ? (
                    <div className="recent-list">
                      {applications.slice(0, 5).map((item) => (
                        <ApplicationRow
                          key={item.id}
                          application={item}
                          onClick={() => setActiveApplication(item)}
                        />
                      ))}
                    </div>
                  ) : (
                    <EmptyState onAdd={addApplication} onImport={() => setShowImport(true)} />
                  )}
                </div>
                <div className="panel quick-panel">
                  <div className="panel-heading">
                    <div>
                      <h3>Actions rapides</h3>
                      <p>Gagne du temps sur ta prochaine session</p>
                    </div>
                  </div>
                  <button className="quick-action" onClick={addApplication}>
                    <span className="quick-icon qi-blue">
                      <Icon name="plus" />
                    </span>
                    <span>
                      <strong>Ajouter une entreprise</strong>
                      <small>Offre ou candidature spontanée</small>
                    </span>
                    <Icon name="arrow" />
                  </button>
                  <button className="quick-action" onClick={() => setShowImport(true)}>
                    <span className="quick-icon qi-purple">
                      <Icon name="upload" />
                    </span>
                    <span>
                      <strong>Importer plusieurs offres</strong>
                      <small>Depuis un fichier ou un copier-coller CSV</small>
                    </span>
                    <Icon name="arrow" />
                  </button>
                  <button className="quick-action" onClick={() => setView('profile')}>
                    <span className="quick-icon qi-green">
                      <Icon name="user" />
                    </span>
                    <span>
                      <strong>Mettre à jour mon profil</strong>
                      <small>Compétences, outils, expériences</small>
                    </span>
                    <Icon name="arrow" />
                  </button>
                  <div className="mini-note">
                    <Icon name="clock" />
                    <span>
                      Astuce : regroupe tes candidatures par session, puis relis chaque lettre avant l’envoi.
                    </span>
                  </div>
                </div>
              </section>
            </>
          )}

          {view === 'applications' && (
            <>
              <section className="page-title-row">
                <div>
                  <div className="eyebrow">PIPELINE DE RECRUTEMENT</div>
                  <h1>Mes candidatures</h1>
                  <p>Prépare, personnalise et suis chaque prise de contact.</p>
                </div>
                <div className="title-actions">
                  <button
                    className="button button-outline"
                    onClick={() =>
                      downloadText('suivi-candidatures.json', JSON.stringify(applications, null, 2))
                    }
                  >
                    <Icon name="download" />
                    Exporter
                  </button>
                  <button className="button button-outline" onClick={() => setShowImport(true)}>
                    <Icon name="upload" />
                    Importer
                  </button>
                  <button className="button button-primary" onClick={addApplication}>
                    <Icon name="plus" />
                    Ajouter
                  </button>
                </div>
              </section>
              <section className="campaign-toolbar">
                <div className="search-box">
                  <Icon name="search" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Rechercher une entreprise ou un poste…"
                  />
                </div>
                <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                  <option value="all">Tous les statuts</option>
                  <option value="draft">À préparer</option>
                  <option value="ready">Lettres prêtes</option>
                  <option value="sent">Envoyées</option>
                  <option value="to_complete">À compléter sur le site</option>
                  <option value="interview">Entretiens</option>
                  <option value="replied">Réponse reçue</option>
                  <option value="rejected">Sans suite</option>
                  <option value="spontaneous">Spontanées</option>
                  <option value="offer">Réponse à une offre</option>
                </select>
              </section>
              <button className="button button-soft" onClick={() => setView('sessions')}>
                Voir les sessions ({queue.length})
              </button>
              {!selectedIds.length && filteredSites.length > 0 && (
                <button
                  className="button button-primary"
                  disabled={!!webBusy}
                  onClick={() => {
                    const batch = filteredSites;
                    setSelectedIds(batch.map((a) => a.id));
                    void checkSites(batch);
                  }}
                >
                  Vérifier toutes les offres sur site ({filteredSites.length})
                </button>
              )}
              {selectedIds.length > 0 && (
                <div className="bulk-toolbar">
                  <div>
                    <strong>{selectedIds.length} sélectionnée(s)</strong>
                    <span>
                      {mailTargets.length} par e-mail · {sites.length} sur site ·{' '}
                      {selectedApplications.length - mailTargets.length - sites.length} à préparer ou déjà
                      traitées
                    </span>
                    {sites.length > 0 && (
                      <span>
                        Suis les curseurs dans Sessions. Les formulaires à vérifier restent ouverts dans
                        Chrome.
                      </span>
                    )}
                  </div>
                  <div className="bulk-actions">
                    <button
                      className="button button-soft"
                      onClick={() => void generateSelected()}
                      disabled={aiGenerating}
                    >
                      <Icon name="spark" />
                      {aiGenerating ? 'Génération…' : 'Générer les lettres'}
                    </button>
                    {webTargets.length > 0 && (
                      <>
                        {webTargets.length > 1 && (
                          <label className="web-parallel">
                            Sites en parallèle
                            <select
                              value={Math.min(parallelism, webTargets.length)}
                              onChange={(e) => setParallelism(Number(e.target.value))}
                            >
                              {[1, 2, 3].slice(0, webTargets.length).map((n) => (
                                <option key={n} value={n}>
                                  {n}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <details className="web-advanced">
                          <summary>Options de reprise</summary>
                          <label>
                            <input
                              type="checkbox"
                              checked={resume}
                              onChange={(e) => enableResume(e.target.checked)}
                            />
                            Reprendre la saisie après mon intervention (60 s)
                            {chromeClient ? ' · sessions isolées' : ''}
                          </label>
                        </details>
                        {!requiresReview && authorized.length > 0 && (
                          <label>
                            <input
                              type="checkbox"
                              checked={autoBatch}
                              onChange={(e) => setAutoBatch(e.target.checked)}
                            />
                            Autoriser la soumission sur {authorized.length} formulaire(s) approuvé(s)
                          </label>
                        )}
                        <button
                          className="button button-primary"
                          disabled={!!webBusy || aiGenerating}
                          onClick={() => checkSites(webTargets, !requiresReview && autoBatch)}
                        >
                          {webBusy ? 'Vérification…' : 'Enchaîner les sites (' + webTargets.length + ')'}
                        </button>
                        {requiresReview ? (
                          <small>
                            {chromeClient &&
                            webTargets.some((a) =>
                              posting(a.offerUrl)?.api.startsWith('https://api.smartrecruiters.com/'),
                            )
                              ? 'SmartRecruiters · extension en secours. Valide l’envoi à l’étape suivante.'
                              : 'Valide le mode d’envoi à l’étape suivante.'}
                          </small>
                        ) : (
                          !authorized.length && (
                            <small>Préremplissage et étapes automatiques · validation finale manuelle</small>
                          )
                        )}
                      </>
                    )}
                    {mailTargets.length > 0 && (
                      <>
                        {' '}
                        <button
                          className="button button-primary"
                          onClick={() => sendSelected(false)}
                          disabled={sending}
                        >
                          Simuler les e-mails
                        </button>
                        <label>
                          Départ
                          <input
                            type="datetime-local"
                            value={schedule}
                            onChange={(e) => setSchedule(e.target.value)}
                          />
                        </label>
                        <button
                          className="button button-primary"
                          onClick={() => sendSelected(true)}
                          disabled={sending}
                        >
                          <Icon name="mail" />
                          {sending ? 'Envoi…' : 'Envoyer par e-mail (' + mailTargets.length + ')'}
                        </button>
                      </>
                    )}
                    <button className="icon-button danger" onClick={deleteSelected} aria-label="Supprimer">
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
              )}
              <section className="panel table-panel">
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th className="check-col">
                          <input
                            type="checkbox"
                            checked={
                              filteredApplications.length > 0 &&
                              filteredApplications
                                .slice(0, visibleRows)
                                .every((item) => selectedIds.includes(item.id))
                            }
                            onChange={toggleAllVisible}
                          />
                        </th>
                        <th>ENTREPRISE / POSTE</th>
                        <th>TYPE</th>
                        <th>STATUT</th>
                        <th>AJOUTÉE LE</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredApplications.slice(0, visibleRows).map((item) => (
                        <tr key={item.id}>
                          <td>
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(item.id)}
                              onChange={() => toggleSelected(item.id)}
                            />
                          </td>
                          <td>
                            <button className="company-cell" onClick={() => setActiveApplication(item)}>
                              <span className="company-logo">{item.company.slice(0, 1).toUpperCase()}</span>
                              <span>
                                <strong>{item.company}</strong>
                                <small>{item.position || 'Poste à définir'}</small>
                              </span>
                            </button>
                            {actions(item)}
                          </td>
                          <td>
                            <span className="type-label">
                              {item.kind === 'spontaneous' ? 'Spontanée' : 'Offre'}
                            </span>
                          </td>
                          <td>
                            <span className={`status-pill ${statusClasses[item.status]}`}>
                              {statusLabels[item.status]}
                            </span>
                          </td>
                          <td className="date-cell">
                            {new Date(item.createdAt).toLocaleDateString('fr-FR')}
                          </td>
                          <td>
                            <button
                              className="row-more"
                              onClick={() => setActiveApplication(item)}
                              aria-label="Ouvrir le détail"
                            >
                              •••
                            </button>
                          </td>
                        </tr>
                      ))}
                      {!filteredApplications.length && (
                        <tr>
                          <td colSpan={6}>
                            <EmptyState onAdd={addApplication} onImport={() => setShowImport(true)} />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="table-footer">
                  <span>{filteredApplications.length} résultat(s)</span>
                  {filteredApplications.length > visibleRows && (
                    <button className="button button-soft" onClick={() => showRows((n) => n + 100)}>
                      Voir 100 dossiers de plus
                    </button>
                  )}
                  <span>Les données restent enregistrées dans ce navigateur.</span>
                </div>
              </section>
              <div className="campaign-bottom">
                <div className="campaign-info">
                  <Icon name="shield" />
                  <span>
                    Chaque lettre doit être relue et chaque envoi validé. L’application n’envoie rien sans
                    action explicite.
                  </span>
                </div>
                <button
                  className="button button-soft"
                  onClick={() => void generateSelected()}
                  disabled={aiGenerating}
                >
                  <Icon name="spark" />
                  Préparer les brouillons
                </button>
              </div>
            </>
          )}

          {view === 'profile' && (
            <>
              <section className="page-title-row">
                <div>
                  <div className="eyebrow">BASE DE PERSONNALISATION</div>
                  <h1>Mon profil</h1>
                  <p>Ces informations servent de base aux lettres et aux formulaires de candidature.</p>
                </div>
                <button className="button button-outline" onClick={exportProfile}>
                  <Icon name="download" />
                  Exporter pour l’extension
                </button>
              </section>
              {cvPanel}
              <Versions items={applications} save={session.save} activate={setCvFile} />
              <AnswerBook value={profile.answers} save={(v) => updateProfile('answers', v)} />
              <div className="profile-layout">
                <section className="panel profile-form">
                  <div className="panel-heading">
                    <div>
                      <h3>Informations personnelles</h3>
                      <p>Vérifie les coordonnées avant de lancer une campagne.</p>
                    </div>
                    <span className="edit-tag">MODIFIABLE</span>
                  </div>
                  <div className="form-grid">
                    <Field
                      label="Nom complet"
                      value={profile.name}
                      onChange={(value) => updateProfile('name', value)}
                    />
                    <details className="field full">
                      <summary>Prénom et nom composés pour les formulaires</summary>
                      <Field
                        label="Prénom(s)"
                        value={profile.givenName || ''}
                        onChange={(value) => updateProfile('givenName', value)}
                      />
                      <Field
                        label="Nom de famille"
                        value={profile.familyName || ''}
                        onChange={(value) => updateProfile('familyName', value)}
                      />
                      <small>
                        Si tu les renseignes, vérifie que les deux champs correspondent au nom complet.
                      </small>
                    </details>
                    <Field
                      label="E-mail"
                      value={profile.email}
                      onChange={(value) => updateProfile('email', value)}
                    />
                    <Field
                      label="Téléphone"
                      value={profile.phone}
                      onChange={(value) => updateProfile('phone', value)}
                    />
                    <Field
                      label="Ville / mobilité"
                      value={profile.city}
                      onChange={(value) => updateProfile('city', value)}
                    />
                    <div className="field full">
                      <label>Intitulé professionnel</label>
                      <input
                        value={profile.headline}
                        onChange={(event) => updateProfile('headline', event.target.value)}
                      />
                    </div>
                    <div className="field full">
                      <label>Présentation professionnelle</label>
                      <textarea
                        rows={5}
                        value={profile.summary}
                        onChange={(event) => updateProfile('summary', event.target.value)}
                      />
                    </div>
                    <div className="field full">
                      <label>Compétences (une par ligne)</label>
                      <textarea
                        rows={6}
                        value={profile.skills.join('\n')}
                        onChange={(event) =>
                          updateProfile(
                            'skills',
                            event.target.value
                              .split('\n')
                              .map((item) => item.trim())
                              .filter(Boolean),
                          )
                        }
                      />
                    </div>
                    <div className="field full">
                      <label>Outils et logiciels maîtrisés</label>
                      <textarea
                        rows={3}
                        value={profile.tools.join('\n')}
                        onChange={(event) =>
                          updateProfile(
                            'tools',
                            event.target.value
                              .split('\n')
                              .map((item) => item.trim())
                              .filter(Boolean),
                          )
                        }
                      />
                    </div>
                    <div className="field full">
                      <label>Expériences professionnelles détaillées</label>
                      <textarea
                        rows={9}
                        value={profile.experience}
                        onChange={(event) => updateProfile('experience', event.target.value)}
                      />
                      <small>
                        Utilisées par le générateur pour sélectionner les expériences pertinentes. Corrige les
                        dates et missions incertaines avant toute candidature.
                      </small>
                    </div>
                  </div>
                  <div className="form-footer">
                    <span>
                      <Icon name="check" />
                      Enregistrement automatique sur cet appareil
                    </span>
                    <button
                      className="button button-primary"
                      onClick={() => setNotice({ type: 'success', text: 'Profil enregistré.' })}
                    >
                      Enregistrer le profil
                    </button>
                  </div>
                </section>
                <aside className="profile-side">
                  <div className="panel profile-completeness">
                    <div className="completion-icon">
                      <Icon name="user" />
                    </div>
                    <h3>Un profil bien renseigné donne de meilleures lettres.</h3>
                    <p>
                      Vérifie les missions, les outils et les dates. Le générateur n’utilisera que les
                      informations présentes ici.
                    </p>
                    <div className="completion-meter">
                      <span
                        style={{
                          width: `${([profile.name, profile.email, profile.phone, profile.summary, profile.skills.length, profile.experience].filter(Boolean).length / 6) * 100}%`,
                        }}
                      ></span>
                    </div>
                    <small>Profil de base complété</small>
                  </div>
                </aside>
              </div>
            </>
          )}

          {view === 'settings' && (
            <>
              <section className="page-title-row">
                <div>
                  <div className="eyebrow">CONNEXIONS ET OUTILS</div>
                  <h1>Configuration</h1>
                  <p>Active les fonctions avancées pour générer et envoyer depuis l’application.</p>
                </div>
              </section>
              <section className="panel discovery">
                <h3>Sauvegarde du navigateur</h3>
                <p>
                  Le fichier contient les coordonnées, les lettres et le suivi. Conserve-le dans un dossier
                  privé. Le CV et la file SQLite sont sauvegardés séparément.
                </p>
                <button
                  className="button button-outline"
                  onClick={() =>
                    downloadText(
                      'sauvegarde-flow.json',
                      JSON.stringify({ version: 1, profile, applications }),
                    )
                  }
                >
                  Sauvegarder
                </button>
                <label>
                  Restaurer une sauvegarde ou un profil JSON
                  <input
                    type="file"
                    accept=".json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const data = readBackup(await file.text());
                        if (
                          confirm(
                            data.applications
                              ? 'Remplacer le profil et le suivi actuels ?'
                              : 'Remplacer le profil actuel ?',
                          )
                        ) {
                          setProfile(data.profile);
                          if (data.applications) setApplications(data.applications);
                          setSelectedIds([]);
                        }
                      } catch {
                        setNotice({ type: 'error', text: 'Fichier de sauvegarde invalide.' });
                      }
                    }}
                  />
                </label>
              </section>
              <Permissions changed={changed} />
              <div className="settings-grid">
                <section className="panel setting-card">
                  <div className="setting-card-top">
                    <span className="setting-icon setting-ai">
                      <Icon name="spark" />
                    </span>
                    <span className={`connection-tag ${config.aiReady ? 'tag-ok' : 'tag-off'}`}>
                      {config.aiReady ? 'Configurée' : 'Non configurée'}
                    </span>
                  </div>
                  <h3>Claude</h3>
                  <p>
                    {config.usage?.calls ?? 0} appels réussis · {config.usage?.tokens ?? 0} tokens ·{' '}
                    {config.usage?.cost == null
                      ? 'Tarifs à renseigner'
                      : config.usage.cost.toFixed(4) + ' € estimés'}
                  </p>
                  <p>
                    Crée une lettre différente pour chaque entreprise à partir du profil, de l’offre et des
                    informations que tu ajoutes. La clé API reste côté serveur.
                  </p>
                  <div className="setting-hint">
                    Configuration : <code>ANTHROPIC_API_KEY</code> dans <code>.env</code>
                  </div>
                </section>
                <section className="panel setting-card">
                  <div className="setting-card-top">
                    <span className="setting-icon setting-mail">
                      <Icon name="mail" />
                    </span>
                    <span className={`connection-tag ${config.smtpReady ? 'tag-ok' : 'tag-off'}`}>
                      {config.smtpReady ? 'Configuré' : 'Non configuré'}
                    </span>
                  </div>
                  <h3>Envoi d’e-mails SMTP</h3>
                  <p>
                    Envoie le CV et la lettre PDF personnalisée en pièces jointes. Chaque campagne nécessite
                    une validation explicite.
                  </p>
                  <div className="setting-hint">
                    Configuration : <code>SMTP_HOST</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>{' '}
                    dans <code>.env</code>
                  </div>
                </section>
                <section className="panel setting-card">
                  <div className="setting-card-top">
                    <span className="setting-icon setting-browser">
                      <Icon name="external" />
                    </span>
                    <span className={`connection-tag ${chromeClient ? 'tag-ok' : 'tag-off'}`} role="status">
                      {chromeClient ? 'Extension connectée' : 'Extension à connecter'}
                    </span>
                  </div>
                  <h3>Assistant de formulaire Chrome</h3>
                  <p>
                    L’extension prend le relais si le navigateur isolé échoue à l’ouverture d’un formulaire
                    SmartRecruiters compatible. Valide le lot une seule fois. Le profil, le CV et les lettres
                    sont déjà liés aux dossiers.
                  </p>
                  <div className="setting-hint">
                    {chromeClient ? (
                      document.documentElement.dataset.flowChromeVersion ? (
                        'Version ' +
                        document.documentElement.dataset.flowChromeVersion +
                        ' · Garde cet onglet ouvert. Aucune importation dans l’extension n’est nécessaire pour un lot.'
                      ) : (
                        'Ancienne extension détectée. Actualise CandidatureFlow dans chrome://extensions puis recharge cette page.'
                      )
                    ) : (
                      <>
                        Dans <code>chrome://extensions</code>, active le mode développeur. Charge le dossier{' '}
                        <code>extension/</code> du projet ou actualise l’extension existante. Vérifie les
                        accès demandés puis recharge cette page dans le même profil Chrome.
                      </>
                    )}
                  </div>
                </section>
                <section className="panel setting-card">
                  <div className="setting-card-top">
                    <span className="setting-icon setting-data">
                      <Icon name="shield" />
                    </span>
                    <span className="connection-tag tag-ok">Local</span>
                  </div>
                  <h3>Stockage et confidentialité</h3>
                  <p>
                    Le profil et les candidatures restent dans le stockage local du navigateur. Le CV et le
                    cache IA sont conservés sur le serveur local. La génération IA transmet les informations
                    du profil et de l’offre à Claude.
                  </p>
                  <div className="setting-hint">
                    Sauvegarde : exporte régulièrement le profil JSON et conserve une copie du CV.
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </main>

      {formApplication && (
        <Modal
          title="Ajouter une candidature"
          subtitle="Ajoute une offre ou une entreprise à contacter spontanément."
          onClose={() => setFormApplication(null)}
        >
          <ApplicationForm
            application={formApplication}
            onChange={(patch) =>
              setFormApplication((current) => (current ? { ...current, ...patch } : current))
            }
            onSave={saveApplicationForm}
          />
        </Modal>
      )}

      {showImport && (
        <Modal
          title="Importer plusieurs candidatures"
          subtitle="Colle un tableau CSV ou importe une liste préparée dans Excel."
          onClose={() => setShowImport(false)}
        >
          <div className="import-content">
            <div className="import-instructions">
              <strong>Format accepté</strong>
              <code>Entreprise ; Poste ; Email ; Site ; Type ; Description ; URL</code>
              <span>
                Le type peut être « offre » ou « spontanée ». Les doublons entreprise + poste sont ignorés.
              </span>
            </div>
            <label className="csv-file-label">
              Importer un fichier CSV{' '}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void file.text().then(setCsvText);
                }}
              />
            </label>
            <textarea
              className="csv-area"
              rows={8}
              placeholder={
                'Entreprise;Poste;Email;Site;Type;Description;URL\nExemple SAS;Agent administratif;recrutement@exemple.fr;https://exemple.fr;offre;Gestion de dossiers et saisie;https://…'
              }
              value={csvText}
              onChange={(event) => setCsvText(event.target.value)}
            />
            <div className="modal-actions">
              <button className="button button-outline" onClick={() => setShowImport(false)}>
                Annuler
              </button>
              <button className="button button-primary" onClick={importCsv}>
                <Icon name="upload" />
                Importer la liste
              </button>
            </div>
          </div>
        </Modal>
      )}

      {proposal && (
        <Modal
          title="Compléter mon profil"
          subtitle="Les ajouts sont cochés. Tes informations actuelles restent prioritaires."
          onClose={() => setProposal(null)}
        >
          <div className="merge-review">
            {!changes.length && <p>Ton profil contient déjà les informations trouvées dans ce CV.</p>}
            {changes.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={selection.includes(k)}
                  onChange={(e) =>
                    setSelection(e.target.checked ? [...selection, k] : selection.filter((x) => x !== k))
                  }
                />
                <span>
                  <strong>{fields[k]}</strong>
                  {display(profile[k]) && <small>Actuellement · {display(profile[k])}</small>}
                  <span>{display(suggested[k])}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="merge-actions">
            <button className="button button-outline" onClick={() => setProposal(null)}>
              Fermer
            </button>
            {changes.length > 0 && (
              <button
                className="button button-primary"
                disabled={!selection.length}
                onClick={() => {
                  setPrevious(profile);
                  setProfile(combine(profile, proposal, selection));
                  setProposal(null);
                  setCvInfo('Profil complété et enregistré.');
                }}
              >
                Appliquer la sélection ({selection.length})
              </button>
            )}
          </div>
        </Modal>
      )}
      {activeApplication && (
        <Modal
          title={activeApplication.company}
          subtitle={`${activeApplication.position || 'Poste à définir'} · ${activeApplication.kind === 'spontaneous' ? 'Candidature spontanée' : 'Réponse à une offre'}`}
          wide
          onClose={() => setActiveApplication(null)}
        >
          <ApplicationDetail
            application={activeApplication}
            onUpdate={(patch) => updateApplication(activeApplication.id, patch)}
            onGenerate={async () => {
              setAiGenerating(true);
              const result = await generateOne(activeApplication);
              updateApplication(activeApplication.id, result);
              setActiveApplication(result);
              setAiGenerating(false);
              setNotice({
                type: 'success',
                text: 'Lettre préparée. Relis-la et ajuste-la avant tout envoi.',
              });
            }}
            generating={aiGenerating}
            onExport={() => exportLetter(activeApplication)}
            onOpenMail={() => openMailDraft(activeApplication)}
            channelActions={actions(activeApplication, true)}
          />
        </Modal>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  detail,
  icon,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  icon: string;
  tone: string;
}) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone}`}>
        <Icon name={icon} />
      </div>
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder = '',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <input value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function EmptyState({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  return (
    <div className="empty-state">
      <div className="empty-illustration">
        <Icon name="briefcase" />
      </div>
      <h4>Ton espace est prêt à démarrer</h4>
      <p>Ajoute une première entreprise ou importe plusieurs offres pour constituer ton pipeline.</p>
      <div>
        <button className="button button-primary" onClick={onAdd}>
          <Icon name="plus" />
          Ajouter une candidature
        </button>
        <button className="button button-outline" onClick={onImport}>
          <Icon name="upload" />
          Importer une liste
        </button>
      </div>
    </div>
  );
}

function ApplicationRow({ application, onClick }: { application: Application; onClick: () => void }) {
  return (
    <button className="recent-row" onClick={onClick}>
      <span className="company-logo">{application.company.slice(0, 1).toUpperCase()}</span>
      <span className="recent-main">
        <strong>{application.company}</strong>
        <small>{application.position || 'Poste à définir'}</small>
      </span>
      <span className={`status-pill ${statusClasses[application.status]}`}>
        {statusLabels[application.status]}
      </span>
      <span className="recent-date">{new Date(application.createdAt).toLocaleDateString('fr-FR')}</span>
      <Icon name="arrow" />
    </button>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            <p>{subtitle}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fermer">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ApplicationForm({
  application,
  onChange,
  onSave,
}: {
  application: Application;
  onChange: (patch: Partial<Application>) => void;
  onSave: () => void;
}) {
  return (
    <div className="application-form">
      <div className="field full">
        <label>Type de candidature</label>
        <div className="segmented">
          <button
            className={application.kind === 'offer' ? 'selected' : ''}
            onClick={() => onChange({ kind: 'offer' })}
          >
            Répondre à une offre
          </button>
          {validEmail(application.email) && (
            <button
              className={application.kind === 'spontaneous' ? 'selected' : ''}
              onClick={() => onChange({ kind: 'spontaneous' })}
            >
              Candidature spontanée par e-mail
            </button>
          )}
        </div>
      </div>
      <div className="form-grid">
        <Field
          label="Entreprise *"
          value={application.company}
          onChange={(value) => onChange({ company: value })}
          placeholder="Nom de l’entreprise"
        />
        <Field
          label="Poste visé"
          value={application.position}
          onChange={(value) => onChange({ position: value })}
          placeholder="Agent administratif, opérateur logistique…"
        />
        <Field
          label="E-mail de recrutement"
          value={application.email}
          onChange={(value) =>
            onChange({ email: value, kind: validEmail(value) ? application.kind : 'offer' })
          }
          placeholder="recrutement@entreprise.fr"
        />
        <Field
          label="Site carrière"
          value={application.website}
          onChange={(value) => onChange({ website: value })}
          placeholder="https://…"
        />
        <div className="field full">
          <label>Lien de l’offre ou du formulaire</label>
          <input
            value={application.offerUrl}
            onChange={(event) => onChange({ offerUrl: event.target.value })}
            placeholder="https://…"
          />
        </div>
        <div className="field full">
          <label>Description du poste / informations sur l’entreprise</label>
          <textarea
            rows={5}
            value={application.description}
            onChange={(event) => onChange({ description: event.target.value })}
            placeholder="Colle ici les missions de l’offre ou quelques informations fiables sur l’entreprise. La lettre sera plus précise."
          />
        </div>
        <div className="field full">
          <label>Notes personnelles (facultatif)</label>
          <textarea
            rows={2}
            value={application.notes}
            onChange={(event) => onChange({ notes: event.target.value })}
            placeholder="Ex. : entreprise proche du domicile, intérêt pour son activité…"
          />
        </div>
      </div>
      <div className="modal-actions">
        <button className="button button-outline" onClick={onSave}>
          Enregistrer sans générer
        </button>
        <button className="button button-primary" onClick={onSave}>
          <Icon name="check" />
          Enregistrer
        </button>
      </div>
    </div>
  );
}

function ApplicationDetail({
  application,
  onUpdate,
  onGenerate,
  generating,
  onExport,
  onOpenMail,
  channelActions,
}: {
  application: Application;
  onUpdate: (patch: Partial<Application>) => void;
  onGenerate: () => void;
  generating: boolean;
  onExport: () => void;
  onOpenMail: () => void;
  channelActions: ReactNode;
}) {
  return (
    <div className="detail-content">
      <div className="detail-grid">
        <div className="detail-main">
          <div className="detail-meta">
            <span className={`status-pill ${statusClasses[application.status]}`}>
              {statusLabels[application.status]}
            </span>
            <span className="type-label">
              {application.kind === 'spontaneous' ? 'Spontanée' : 'Offre ciblée'}
            </span>
          </div>
          <div className="detail-section">
            <div className="detail-section-title">
              <h3>Informations de candidature</h3>
              <span>MODIFIABLE</span>
            </div>
            <div className="form-grid">
              <Field
                label="Poste"
                value={application.position}
                onChange={(value) => onUpdate({ position: value })}
              />
              <Field
                label="E-mail destinataire"
                value={application.email}
                onChange={(value) => onUpdate({ email: value, emailOptOut: true, detectedEmail: undefined })}
              />
              <Field
                label="Lien de candidature"
                value={application.offerUrl}
                onChange={(value) =>
                  onUpdate({
                    offerUrl: value,
                    ...(application.detectedEmail ? { email: '', detectedEmail: undefined } : {}),
                  })
                }
              />
              <Field
                label="Site entreprise"
                value={application.website}
                onChange={(value) => onUpdate({ website: value })}
              />
              <div className="field full">
                <label>Description / missions</label>
                <textarea
                  rows={4}
                  value={application.description}
                  onChange={(event) => onUpdate({ description: event.target.value })}
                />
              </div>
            </div>
          </div>
          <div className="detail-section">
            <div className="detail-section-title">
              <h3>Lettre de motivation</h3>
              <span>
                {application.letter ? `${application.letter.trim().split(/\s+/).length} MOTS` : 'NON GÉNÉRÉE'}
              </span>
            </div>
            {application.letter && letterIssue(application) && (
              <p role="alert">{letterIssue(application)} · corrige avant envoi.</p>
            )}
            {application.email && application.emailOptOut && (
              <label>
                <input
                  type="checkbox"
                  checked={false}
                  onChange={() => {
                    if (
                      confirm(
                        'As-tu vérifié que cette adresse de recrutement accepte ce type de candidature et qu’aucun refus ne s’applique ?',
                      )
                    )
                      onUpdate({ emailOptOut: false });
                  }}
                />
                Valider ce destinataire après vérification
              </label>
            )}
            <div className="letter-toolbar">
              <button className="button button-soft" onClick={onGenerate} disabled={generating}>
                <Icon name="spark" />
                {generating ? 'Génération…' : application.letter ? 'Régénérer' : 'Générer une lettre'}
              </button>
              <button className="button button-outline" onClick={onExport} disabled={!application.letter}>
                <Icon name="download" />
                Télécharger la lettre PDF
              </button>
            </div>
            <textarea
              className="letter-editor"
              rows={18}
              value={application.letter}
              onChange={(event) =>
                onUpdate({
                  letter: event.target.value,
                  letterSource: 'Correction manuelle',
                  status: application.sentAt
                    ? application.status
                    : event.target.value.trim()
                      ? 'ready'
                      : 'draft',
                })
              }
              placeholder="La lettre personnalisée apparaîtra ici. Tu peux ensuite la modifier directement."
            />
            <small className="field-hint">
              {application.letterSource} · Relis les noms, les missions et chaque affirmation avant l’envoi.
              Tu peux corriger le texte directement.
            </small>
          </div>
        </div>
        <aside className="detail-sidebar">
          <div className="detail-side-card">
            <h4>Postuler</h4>
            {channelActions}
            {validEmail(application.email) && (
              <button className="button button-outline block" onClick={onOpenMail}>
                Ouvrir un brouillon sans pièces jointes
              </button>
            )}
          </div>
          <div className="detail-side-card">
            <h4>Suivi de candidature</h4>
            <label className="field-label">Statut</label>
            <select
              className="full-select"
              value={application.status}
              onChange={(event) =>
                onUpdate({
                  status: event.target.value as ApplicationStatus,
                  sentAt:
                    event.target.value === 'sent'
                      ? application.sentAt || new Date().toISOString()
                      : application.sentAt,
                })
              }
            >
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <label className="field-label">Objet de l’e-mail</label>
            <input
              className="detail-input"
              value={application.emailSubject || makeEmailSubject(application)}
              onChange={(event) => onUpdate({ emailSubject: event.target.value })}
            />
            <div className="detail-date">
              <Icon name="clock" />
              Ajoutée le {new Date(application.createdAt).toLocaleDateString('fr-FR')}
            </div>
          </div>
          <div className="detail-side-tip">
            <Icon name="shield" />
            <span>
              Une lettre doit rester exacte, concrète et adaptée au poste. Pas d’envoi automatique non relu.
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default App;
