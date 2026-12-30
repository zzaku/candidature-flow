import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
test('réouverture v1, sauvegarde privée, restauration neutralisée et import idempotent', async () => {
  const dir = process.env.FLOW_DATA,
    file = dir + '/flow.sqlite',
    v1 = new DatabaseSync(file);
  v1.exec(`create table queue(id integer primary key,application text,fingerprint text,mode text,due integer,state text,payload text,digest text,attempts integer,updated integer);
 insert into queue values(1,'old','example','smtp',0,'attente','{}','cv',0,0);
 create table web_attempts(url text primary key,created integer);insert into web_attempts values('old-ref',0);`);
  v1.close();
  const { db, sync } = await import('../server/store.ts');
  const data = { profile: { name: 'Test' }, applications: [{ id: 'old', emailOptOut: true }] };
  assert.equal(sync(data), sync(data));
  assert.equal(db.prepare('select count(*) n from dossiers').get().n, 1);
  assert.deepEqual(
    db
      .prepare('select state from tasks order by id')
      .all()
      .map((r) => r.state),
    ['intervention', 'incertain'],
  );
  db.close();
  const backup = dir + '/' + readdirSync(dir).find((n) => n.startsWith('backup-'));
  for (const [k, path] of [backup, file].entries()) {
    const out = dir + '/restored' + k;
    execFileSync(process.execPath, ['--import', 'tsx', 'server/restore.ts', path, out]);
    const copy = new DatabaseSync(out + '/flow.sqlite');
    assert.equal(copy.prepare('select state from queue').get().state, 'suspendu');
    assert.equal(copy.prepare('select count(*) n from web_attempts').get().n, 1);
    copy.close();
  }
});

test('migration v4 vers v5, copie privée, profil, CV et campagne séquentielle préservés', () => {
  const dir = process.env.FLOW_DATA + '/v4';
  const env = { ...process.env, FLOW_DATA: dir };
  const open = () => execFileSync(process.execPath, ['--import', 'tsx', 'server/store.ts'], { env });
  open();
  const file = dir + '/flow.sqlite',
    db = new DatabaseSync(file);
  db.exec(`drop index active_tasks;
    alter table campaigns drop column parallelism;
    insert into campaigns(id,state,digest) values('lot','pause','fixture');
    insert into workspace values(1,'revision','{}');
    insert into cv values(1,x'74657374');
    pragma user_version=4;`);
  db.close();
  open();
  const migrated = new DatabaseSync(file, { readOnly: true });
  assert.equal(
    migrated
      .prepare("select parallelism from campaigns where id='lot' and state='pause' and digest='fixture'")
      .get().parallelism,
    1,
  );
  assert.equal(migrated.prepare('select revision from workspace').get().revision, 'revision');
  assert.equal(Buffer.from(migrated.prepare('select pdf from cv').get().pdf).toString(), 'test');
  migrated.close();
  const backup = new DatabaseSync(dir + '/' + readdirSync(dir).find((n) => n.startsWith('backup-v4-')), {
    readOnly: true,
  });
  assert.equal(backup.prepare('pragma user_version').get().user_version, 4);
  backup.close();
});
