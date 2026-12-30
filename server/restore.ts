// Restore into a new directory only. Never open the live database for writing.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
const [source, target] = process.argv.slice(2);
if (!source || !target) throw Error('Usage: npm run restore -- fichier.sqlite nouveau-dossier');
const input = new DatabaseSync(source, { readOnly: true });
if (input.prepare('pragma integrity_check').get()?.integrity_check !== 'ok') throw Error('Base invalide');
mkdirSync(target, { mode: 0o700 });
const output = resolve(target, 'flow.sqlite');
input.prepare('vacuum into ?').run(output);
input.close();
chmodSync(output, 0o600);
const db = new DatabaseSync(output);
const table = (name: string) =>
  db.prepare("select 1 from sqlite_master where type='table' and name=?").get(name);
db.exec('begin immediate');
if (table('queue'))
  db.exec(
    "update queue set state=case when state='en cours' then 'incertain' else 'suspendu' end where state in ('attente','en cours')",
  );
if (table('campaigns')) {
  db.exec(`update campaigns set state='suspendue' where state in ('active','pause');
 insert into history(job,state,phase,reason,at) select id,case when exposed then 'incertain' else 'intervention' end,'restore','legacy',unixepoch()*1000 from tasks where state='attente' or owner is not null;
 update tasks set state=case when exposed then 'incertain' else 'intervention' end,owner=null,lease=null,reason='legacy' where state='attente' or owner is not null;`);
}
if (table('drafts'))
  db.exec("update drafts set state='pause',lease=null,owner=null where state in ('attente','préparation')");
if (table('rules')) db.exec('update rules set enabled=0');
db.exec('commit');
db.close();
console.log('Copie restaurée. Tâches suspendues, nouvelle validation nécessaire.');
