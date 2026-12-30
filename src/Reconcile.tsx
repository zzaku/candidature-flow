import { useState } from 'react';
import { reconcile } from './lib/reconcile';
import { combine } from './lib/profile';
import { readBackup } from './lib/backup';
import { loadApplications, loadProfile } from './lib/storage';
import type { Application, CandidateProfile } from './types';
import { post } from './Sessions';

type Data = { profile: CandidateProfile; applications: Application[] };
export function Reconcile({ restore }: { restore: (p: CandidateProfile, a: Application[]) => void }) {
  const [draft, set] = useState<{
    base: string;
    before: string;
    merged: Data;
    extra: Application[];
    count: number;
  }>();
  const [note, notify] = useState('');
  const current = () => ({ profile: loadProfile(), applications: loadApplications() });
  async function compare() {
    try {
      const data = await (await fetch('/api/workspace')).json();
      if (!data?.revision) return notify('Aucune copie serveur.');
      const saved = readBackup(JSON.stringify({ ...data, version: 1 }));
      const local = current();
      const applications = reconcile(local.applications, saved.applications!);
      const merged = { applications, profile: combine(local.profile, saved.profile) };
      set({
        base: data.revision,
        before: JSON.stringify(local),
        merged,
        extra: applications.slice(local.applications.length),
        count: saved.applications!.length,
      });
      notify('');
    } catch {
      notify('Comparaison indisponible.');
    }
  }
  async function apply() {
    if (
      !draft ||
      !confirm(
        'Compléter les champs vides et conserver les dossiers du navigateur en cas de doublon ? Les deux copies initiales seront archivées sur ce serveur.',
      )
    )
      return;
    try {
      if (JSON.stringify(current()) !== draft.before) throw Error();
      const response = await post('/api/workspace', {
        ...draft.merged,
        base: draft.base,
        archive: JSON.parse(draft.before),
      });
      if (JSON.stringify(current()) !== draft.before) throw Error();
      localStorage.setItem('flow.revision', response.revision);
      restore(draft.merged.profile, draft.merged.applications);
    } catch {
      notify('Copie modifiée ou stockage insuffisant. Compare à nouveau avant de continuer.');
    }
  }
  return (
    <div className="upgrade">
      <button className="button button-outline" onClick={compare}>
        Rapprocher les dossiers
      </button>
      {draft && (
        <div>
          <p>
            {draft.count} sur le serveur · {draft.merged.applications.length - draft.extra.length} dans le
            navigateur · {draft.extra.length} à récupérer.
          </p>
          <p>
            Les dossiers déjà présents gardent la version du navigateur. Les informations manquantes du
            profil, les compétences et les outils sont complétés.
          </p>
          <div className="upgrade-list">
            {draft.extra.map((a) => (
              <p key={a.id}>
                {a.company} · {a.position}
              </p>
            ))}
          </div>
          <button className="button button-primary" onClick={apply}>
            Conserver les {draft.merged.applications.length} dossiers
          </button>
          <button className="button button-soft" onClick={() => set(undefined)}>
            Annuler
          </button>
        </div>
      )}
      <p role="status">{note}</p>
    </div>
  );
}
