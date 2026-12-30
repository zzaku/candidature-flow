import { useEffect, useState } from 'react';
import { post } from './Sessions';
type Board = {
  source: string;
  board: string;
  enabled: number;
  updated: number;
  state: string;
  count: number;
  error: string;
};
export function Connectors({ imported }: { imported: () => void }) {
  const [rows, set] = useState<Board[]>([]),
    [text, edit] = useState(''),
    [notice, notify] = useState(''),
    [links, paste] = useState('');
  useEffect(() => {
    fetch('/api/boards')
      .then((r) => r.json())
      .then(set)
      .catch(() => notify('Registre indisponible.'));
  }, []);
  async function update(batch: unknown[]) {
    try {
      set(await post('/api/boards', batch));
      notify('Portails enregistrés. Lance une recherche pour les actualiser.');
      edit('');
    } catch {
      notify('Vérifie les identifiants et les sources.');
    }
  }
  async function file(type: string, blob: Blob) {
    try {
      const body = new FormData();
      body.append('file', blob);
      const r = await fetch('/api/import/' + type, { method: 'POST', body });
      if (!r.ok) throw Error();
      notify((await r.json()).count + ' offre(s) ajoutée(s). Lance la recherche sur « Mes imports ».');
      paste('');
      imported();
    } catch {
      notify('Fichier invalide ou trop volumineux. Vérifie le format et les liens HTTPS.');
    }
  }
  return (
    <details className="panel discovery" id="imports">
      <summary>Gérer les portails et importer des offres</summary>
      <p>
        Les trois portails proposent la recherche et l’ouverture. Playwright peut préremplir et soumettre les
        formulaires compatibles après autorisation. Les liens officiels BPCE vérifiés proposent la saisie
        assistée avec validation finale manuelle. Les autres données publiques et imports se consultent
        manuellement.
      </p>
      <p>
        France Travail · accès API sur habilitation. Les alertes Indeed, Welcome to the Jungle et autres liens
        peuvent être importés ci-dessous.
      </p>
      <button
        className="button button-soft"
        onClick={() => update(rows.filter((r) => !r.enabled).map((r) => ({ ...r, enabled: true })))}
        disabled={!rows.some((r) => !r.enabled)}
      >
        Activer les {rows.filter((r) => !r.enabled).length} portails supplémentaires
      </button>
      <div className="session-actions">
        <label>
          CSV ou alerte EML (5 Mio)
          <input
            type="file"
            accept=".csv,.eml"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void file(f.name.endsWith('.eml') ? 'eml' : 'csv', f);
            }}
          />
        </label>
        <label>
          Liens HTTPS
          <textarea value={links} onChange={(e) => paste(e.target.value)} />
        </label>
        <button
          className="button button-outline"
          disabled={!links}
          onClick={() => file('links', new Blob([links]))}
        >
          Importer les liens
        </button>
      </div>
      <small>
        En-têtes CSV · entreprise, poste, ville, contrat, url, description, lat, lon. Les liens ne sont pas
        consultés à l’import.
      </small>
      <p role="status">{notice}</p>
      <div className="session-actions">
        <label>
          Portails à ajouter, un par ligne
          <textarea placeholder="smart,Identifiant" value={text} onChange={(e) => edit(e.target.value)} />
        </label>
        <button
          className="button button-soft"
          disabled={!text.trim()}
          onClick={() =>
            update(
              text
                .trim()
                .split('\n')
                .map((l) => {
                  const [source, board] = l.trim().split(/[,; ]+/);
                  return { source, board, enabled: true };
                }),
            )
          }
        >
          Ajouter les portails
        </button>
      </div>
      {rows.map((r) => (
        <p key={r.source + r.board}>
          <label>
            <input
              type="checkbox"
              checked={!!r.enabled}
              onChange={(e) => update([{ ...r, enabled: e.target.checked }])}
            />{' '}
            {r.board} · {r.source} · {r.state || 'À consulter'} {r.error} · {r.count} offres{' '}
            {r.updated ? new Date(r.updated).toLocaleString() : ''}
          </label>
        </p>
      ))}
    </details>
  );
}

export function Prospects() {
  const [rome, setRome] = useState(''),
    [commune, setCommune] = useState(''),
    [message, set] = useState('');
  return (
    <details className="panel discovery">
      <summary>Découvrir des entreprises avec La Bonne Boîte</summary>
      <p>Les perspectives d’embauche ne donnent aucune autorisation d’envoi.</p>
      <div className="session-actions">
        <label>
          Code ROME
          <input value={rome} onChange={(e) => setRome(e.target.value.toUpperCase())} />
        </label>
        <label>
          Code INSEE de la commune
          <input value={commune} onChange={(e) => setCommune(e.target.value)} />
        </label>
        <button
          className="button button-outline"
          onClick={() =>
            post('/api/prospects', { rome, commune })
              .then((data) =>
                set(data.reason || data.companies.length + ' entreprises · ' + data.companies.join(' · ')),
              )
              .catch((e) => set(e.message))
          }
        >
          Rechercher des employeurs
        </button>
      </div>
      <p role="status">{message}</p>
    </details>
  );
}
export function Journey({ from, to }: { from: string; to: string }) {
  const [result, set] = useState('');
  const route =
    'https://www.google.com/maps/dir/?api=1&travelmode=transit&origin=' +
    encodeURIComponent(from) +
    '&destination=' +
    encodeURIComponent(to);
  return (
    <details>
      <summary>Temps de trajet en transports</summary>
      <p>
        {from} → {to} · Départ maintenant
      </p>
      <button
        className="button button-soft"
        onClick={async () => {
          if (!confirm('Partager les deux lieux avec Île-de-France Mobilités pour calculer le trajet ?'))
            return;
          set('Calcul…');
          try {
            const r = await post('/api/transit', { from, to });
            set(r.from + ' → ' + r.to + ' · ' + r.minutes + ' min · ' + r.transfers + ' correspondance(s)');
          } catch (e) {
            set((e as Error).message);
          }
        }}
      >
        Calculer avec Île-de-France Mobilités
      </button>{' '}
      <a href={route} target="_blank" rel="noreferrer">
        Ouvrir dans Google Maps ↗
      </a>
      <p role="status">{result}</p>
    </details>
  );
}
