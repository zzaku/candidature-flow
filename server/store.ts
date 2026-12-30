import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, chmodSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

export const dir = process.env.FLOW_DATA || 'local-data';
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = dir + '/flow.sqlite',
  existing = existsSync(file);
export const db = new DatabaseSync(file);
chmodSync(file, 0o600);
db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
export function hash(v: string | Buffer) {
  return createHash('sha256').update(v).digest('hex');
}
export function transaction<T>(work: () => T) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
const migrations = [
  `CREATE TABLE IF NOT EXISTS cv(id INTEGER PRIMARY KEY CHECK(id=1),pdf BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS ai(hash TEXT PRIMARY KEY,model TEXT,result TEXT,tokens INTEGER,created INTEGER);`,
  `CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY,application TEXT,fingerprint TEXT,mode TEXT,due INTEGER,state TEXT,payload TEXT,digest TEXT,attempts INTEGER DEFAULT 0,updated INTEGER);
 CREATE TABLE IF NOT EXISTS events(job INTEGER,state TEXT,at INTEGER);
 CREATE TABLE IF NOT EXISTS web_attempts(url TEXT PRIMARY KEY,created INTEGER);
 CREATE TABLE workspace(id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT,data TEXT);
 CREATE TABLE offers(ref TEXT PRIMARY KEY,data TEXT,seen INTEGER);
 CREATE TABLE dossiers(id TEXT PRIMARY KEY,ref TEXT REFERENCES offers(ref),data TEXT,updated INTEGER);
 CREATE TABLE documents(hash TEXT PRIMARY KEY,kind TEXT,data TEXT,created INTEGER);
 CREATE TABLE campaigns(id TEXT PRIMARY KEY,state TEXT,started INTEGER,digest TEXT,profile TEXT REFERENCES documents(hash),expires INTEGER);
 CREATE TABLE tasks(id INTEGER PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),application TEXT,identity TEXT,mode TEXT,company TEXT,due INTEGER,state TEXT,reason TEXT,phase TEXT,attempts INTEGER DEFAULT 0,updated INTEGER,owner TEXT,lease INTEGER,letter TEXT REFERENCES documents(hash),payload TEXT,exposed INTEGER DEFAULT 0,committed INTEGER DEFAULT 0,charged INTEGER,bucket INTEGER DEFAULT 0);
 CREATE INDEX waiting ON tasks(state,due);
 CREATE INDEX identity ON tasks(identity,mode,state);
 CREATE INDEX by_campaign ON tasks(campaign,id);
 CREATE TABLE attempts(id TEXT PRIMARY KEY,job INTEGER REFERENCES tasks(id),started INTEGER,ended INTEGER,state TEXT);
 CREATE TABLE history(seq INTEGER PRIMARY KEY AUTOINCREMENT,job INTEGER REFERENCES tasks(id),state TEXT,phase TEXT,reason TEXT,at INTEGER,correlation TEXT);
 CREATE INDEX timeline ON history(job,seq);
 INSERT INTO campaigns(id,state,started) SELECT 'v1','suspendue',0 WHERE EXISTS(SELECT 1 FROM queue UNION ALL SELECT 1 FROM web_attempts);
 INSERT INTO tasks(id,campaign,application,identity,mode,due,state,reason,phase,attempts,updated,charged,committed)
 SELECT id,'v1',application,fingerprint,mode,due,CASE state WHEN 'en cours' THEN 'incertain' WHEN 'attente' THEN 'intervention' ELSE state END,'legacy','migration',attempts,updated,
 CASE WHEN mode='smtp' AND state IN ('envoyé','incertain','en cours') THEN updated END,state IN ('envoyé','incertain','en cours') FROM queue;
 INSERT INTO history(job,state,phase,at) SELECT job,state,'v1',at FROM events WHERE job IN(SELECT id FROM tasks);
 INSERT INTO tasks(campaign,identity,mode,state,reason,phase,updated,committed) SELECT 'v1',url,'web','incertain','legacy_web','migration',created,1 FROM web_attempts;
 INSERT INTO history(job,state,phase,reason,at) SELECT id,state,phase,reason,updated FROM tasks;
 UPDATE queue SET state='suspendu' WHERE state IN ('en cours','attente');`,
  `CREATE TABLE boards(source TEXT,board TEXT,enabled INTEGER NOT NULL,PRIMARY KEY(source,board));
 CREATE TABLE syncs(key TEXT PRIMARY KEY,cursor INTEGER DEFAULT 0,updated INTEGER,state TEXT,error TEXT,retry INTEGER,total INTEGER,signature TEXT,cycle TEXT);
 CREATE TABLE listings(key TEXT,ref TEXT,data TEXT,seen INTEGER,cycle TEXT,PRIMARY KEY(key,ref));
 CREATE INDEX listing_cycle ON listings(key,cycle);
 CREATE TABLE snapshots(id TEXT PRIMARY KEY,created INTEGER,data TEXT);
 CREATE TABLE details(url TEXT PRIMARY KEY,state TEXT,due INTEGER,data TEXT,tries INTEGER DEFAULT 0);
 INSERT INTO boards VALUES ('lever','blablacar',1),('lever','vestiairecollective',1),('greenhouse','deliveroo',1),('greenhouse','datadog',1),('smart','Eurofins',1),('smart','VeoliaEnvironnementSA',1),('smart','AccorHotel',1),('smart','KIABI',1),('smart','METROMAKRO',1),('smart','SopraSteria1',1);`,
  `CREATE TABLE rules(id TEXT PRIMARY KEY,name TEXT,enabled INTEGER,mode TEXT,due INTEGER,last INTEGER,state TEXT,settings TEXT,lease INTEGER,owner TEXT);
 CREATE TABLE executions(id TEXT PRIMARY KEY,rule TEXT REFERENCES rules(id),started INTEGER,state TEXT,found INTEGER,matched INTEGER,prepared INTEGER,campaign TEXT);
 CREATE TABLE drafts(id INTEGER PRIMARY KEY,batch TEXT,application TEXT,input TEXT,profile TEXT REFERENCES documents(hash),ai INTEGER,state TEXT,source TEXT,result TEXT,owner TEXT,lease INTEGER,updated INTEGER,UNIQUE(batch,application));
 CREATE TABLE ready(seq INTEGER PRIMARY KEY AUTOINCREMENT,draft INTEGER UNIQUE REFERENCES drafts(id));
 CREATE INDEX draft_state ON drafts(state,id);
 CREATE INDEX due_rule ON rules(enabled,due);`,
  `ALTER TABLE campaigns ADD COLUMN parallelism INTEGER NOT NULL DEFAULT 1 CHECK(parallelism BETWEEN 1 AND 3);
 CREATE INDEX active_tasks ON tasks(mode,campaign) WHERE owner IS NOT NULL;`,
  `CREATE TABLE IF NOT EXISTS permissions(url TEXT PRIMARY KEY, expires INTEGER NOT NULL);`,
  `INSERT OR IGNORE INTO boards VALUES ('smart','Veolia',0),('smart','ALTEN',0),('smart','Assystem',0),('smart','EgisGroup',0),('smart','Intermarche',0),('smart','AveryDennison',0),('smart','SGS',0),('smart','Devoteam',0),('smart','Socotec',0),('smart','MAZARS',0),('smart','Ubisoft2',0),('smart','BoschGroup',0),('smart','Boulanger',0),('smart','HanaGroup',0),('smart','SIXT',0),('smart','SEGULATechnologies',0),('smart','Courir',0),('smart','Talan',0),('smart','Wavestone1',0),('smart','JYSK',0),('smart','Believe',0),('smart','GroupeHospitalierParisSaintJoseph',0);`,
  `CREATE TABLE IF NOT EXISTS resumes(id text primary key,label text,pdf blob,created integer);`,
];
const version = () => Number(db.prepare('pragma user_version').get()?.user_version);
if (version() > migrations.length) throw Error('Base plus récente que le serveur');
if (existing && version() < migrations.length) {
  const backup = dir + '/backup-v' + version() + '-' + randomUUID() + '.sqlite';
  db.prepare('VACUUM INTO ?').run(backup);
  chmodSync(backup, 0o600);
}
transaction(() => {
  for (let i = version(); i < migrations.length; i++)
    db.exec(migrations[i] + ' PRAGMA user_version=' + (i + 1));
});
export function documentVersion(kind: string, data: string) {
  const key = hash(kind + data);
  db.prepare('INSERT OR IGNORE INTO documents VALUES(?,?,?,?)').run(key, kind, data, Date.now());
  return key;
}
export function workspace() {
  const row = db.prepare('select * from workspace').get();
  return row ? { revision: String(row.revision), ...JSON.parse(String(row.data)) } : null;
}
export function sync(
  value: { profile: unknown; applications: { id: string; offerUrl?: string }[]; preferences?: unknown },
  base?: string,
  archive?: unknown,
) {
  const data = JSON.stringify(value),
    revision = hash(data);
  return transaction(() => {
    const last = db.prepare('select revision from workspace').get()?.revision;
    if (archive && last === base) {
      documentVersion('merge', JSON.stringify({ server: workspace(), browser: archive }));
    }
    if (last === revision) return revision;
    if (last !== base) throw Error('conflict');
    db.prepare('insert or replace into workspace values(1,?,?)').run(revision, data);
    documentVersion('profile', JSON.stringify(value.profile));
    for (const item of value.applications) {
      const ref = item.offerUrl || null;
      if (ref)
        db.prepare('insert or ignore into offers values(?,?,?)').run(ref, JSON.stringify(item), Date.now());
      db.prepare(
        'insert into dossiers values(?,?,?,?) on conflict(id) do update set data=excluded.data,ref=excluded.ref,updated=excluded.updated where data<>excluded.data',
      ).run(item.id, ref, JSON.stringify(item), Date.now());
    }
    return revision;
  });
}
export async function validPdf(bytes: Buffer) {
  if (
    bytes.length > 10485760 ||
    !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
    !bytes.subarray(-1024).includes('%%EOF')
  )
    return false;
  try {
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
    return doc.getPageCount() > 0;
  } catch {
    return false;
  }
}
