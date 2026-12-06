import { useState } from 'react';
import type { Application } from './types';
export type Employer = {
  company: string;
  email: string;
  website: string;
  city: string;
  description: string;
  matches: string[];
};
export function Spontaneous({
  rows,
  items,
  prepare,
}: {
  rows: Employer[];
  items: Application[];
  prepare: (selected: Employer[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const exists = (e: Employer) =>
    items.some((a) => a.kind === 'spontaneous' && a.email.trim().toLowerCase() === e.email.toLowerCase());
  const available = rows.filter((e) => !exists(e));
  const chosen = available.filter((e) => selected.includes(e.email));
  return (
    <div className="employers">
      <p>
        {rows.length
          ? rows.length +
            ' contacts publiés pour les candidatures spontanées. Vérifie les consignes avant envoi.'
          : 'Aucun contact publié dans cette zone. Essaie une zone plus large.'}
      </p>
      {!!available.length && (
        <div className="batch-tools">
          <label>
            <input
              type="checkbox"
              checked={chosen.length === available.length}
              onChange={(e) => setSelected(e.target.checked ? available.map((x) => x.email) : [])}
            />{' '}
            Tout sélectionner
          </label>
          <button className="button button-primary" disabled={!chosen.length} onClick={() => prepare(chosen)}>
            Préparer la sélection ({chosen.length})
          </button>
        </div>
      )}
      {rows.map((e) => (
        <article key={e.email}>
          <label>
            <input
              type="checkbox"
              disabled={exists(e)}
              checked={exists(e) || selected.includes(e.email)}
              onChange={(ev) =>
                setSelected((old) =>
                  ev.target.checked ? [...old, e.email] : old.filter((x) => x !== e.email),
                )
              }
            />
            <strong>{e.company}</strong> {exists(e) ? '· Déjà dans le suivi' : ''}
          </label>
          <p>
            {e.city} · {e.email}
          </p>
          <p>{e.description}</p>
          <a href={e.website} rel="noreferrer" target="_blank">
            Consulter la page de recrutement ↗
          </a>
        </article>
      ))}
    </div>
  );
}
