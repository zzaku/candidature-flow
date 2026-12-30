import { useEffect, useState } from 'react';
import { post } from './Sessions';
import type { Application } from './types';
export function Versions({
  items,
  save,
  activate,
}: {
  items: Application[];
  save: () => Promise<string>;
  activate: (file: File) => void;
}) {
  const [rows, set] = useState<{ id: string; label: string; created: number }[]>([]),
    [label, name] = useState(''),
    [job, choose] = useState(''),
    [notice, notify] = useState(''),
    [busy, wait] = useState(false);
  const url = '/api/resumes';
  useEffect(() => {
    fetch(url)
      .then((r) => r.json())
      .then(set)
      .catch(() => notify('Lecture indisponible.'));
  }, []);
  async function act(run: () => Promise<void>) {
    wait(true);
    notify('');
    try {
      await run();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <details className="panel discovery upgrade">
      <summary>Mes versions de CV · {rows.length}</summary>
      <p>
        Archive le PDF actuel ou crée un CV ciblé depuis les informations de ton profil. Seul l’ordre des
        compétences et outils change selon le poste. Vérifie le PDF avant de l’activer pour les prochains
        envois.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            set(await post(url, { label, id: job || undefined, revision: await save() }));
            notify('Version enregistrée. Le CV actif reste inchangé.');
            name('');
          });
        }}
      >
        <label>
          Contenu
          <select value={job} onChange={(e) => choose(e.target.value)}>
            <option value="">Conserver le PDF actuel</option>
            {items
              .filter((a) => a.position)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company} · {a.position}
                </option>
              ))}
          </select>
        </label>
        <label>
          Nom de la version
          <input
            value={label}
            placeholder="Ex. Gestion de stock"
            required
            maxLength={200}
            onChange={(e) => name(e.target.value)}
          />
        </label>
        <button disabled={busy} className="button button-primary">
          {job ? 'Créer le PDF ciblé' : 'Archiver'}
        </button>
      </form>
      <p role="status">{notice}</p>
      {rows.map((r) => (
        <article key={r.id} className="upgrade-row">
          <a href={url + '/' + r.id} target="_blank" rel="noreferrer">
            Voir le PDF · {r.label} ↗
          </a>
          <button
            className="button button-soft"
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  'As-tu relu cette version ? Elle remplacera le CV actif pour les prochains envois. Le PDF précédent sera archivé.',
                )
              )
                void act(async () => {
                  const resp = await fetch(url + '/' + r.id);
                  if (!resp.ok) throw Error('Version inaccessible.');
                  const file = new File([await resp.blob()], 'CV.pdf', { type: 'application/pdf' });
                  set(await post(url + '/' + r.id + '/use', { reviewed: true }));
                  activate(file);
                  notify('CV actif · ' + r.label);
                });
            }}
          >
            Utiliser ce CV
          </button>
          <button
            className="button button-outline"
            disabled={busy}
            onClick={() => {
              if (confirm('Supprimer uniquement cette archive ?'))
                void act(async () => set(await (await fetch(url + '/' + r.id, { method: 'DELETE' })).json()));
            }}
          >
            Retirer
          </button>
        </article>
      ))}
    </details>
  );
}
