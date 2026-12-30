import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { runPage, advance } from '../server/web.ts';
import { db, hash, sync } from '../server/store.ts';
import { worker, enqueue } from '../server/queue.ts';
import { defaultProfile } from '../src/data.ts';
test(
  'Greenhouse différé, conflit, champ inconnu, accusé ancien et réponse après clic',
  { timeout: 40000 },
  async (t) => {
    const b = await chromium.launch({ channel: 'chrome' });
    t.after(() => b.close());
    const page = await b.newPage();
    const url = 'https://job-boards.greenhouse.io/Example/jobs/888';
    process.env.AUTHORIZED_APPLICATION_URLS = url;
    const actions = [];
    const p = {
      url,
      profile: { name: 'Alice Test', email: 'alice@example.org' },
      letter: 'Example',
      cv: Buffer.from('fixture'),
      guard: (phase) => actions.push(phase),
    };
    const form =
      '<form method="post"><input name="prenom"><input name="nom"><input name="email"><textarea name="coverLetter"></textarea><input type="file" name="resume"><button type="submit">Submit application</button></form>';
    let content =
      '<script>setTimeout(()=>document.body.innerHTML=' + JSON.stringify(form) + ',2050)</script>';
    let count = 0;
    await page.route('**/*', async (r) => {
      if (r.request().method() === 'POST') {
        count++;
        return r.fulfill({ status: 500, body: 'Thank you for applying' });
      }
      return r.fulfill({ contentType: 'text/html', body: content });
    });
    assert.equal((await runPage(page, p, false)).filled, true);
    content = form.replace('name="email"', 'name="email" value="other@example.org"');
    assert.equal((await runPage(page, p, true)).reason, 'conflict');
    assert.equal(await page.locator('[name=email]').inputValue(), 'other@example.org');
    content = form.replace('</form>', '<input required name="unknown"></form>');
    assert.equal((await runPage(page, p, true)).reason, 'validation');
    content = '<p>Thank you for applying</p>' + form;
    assert.equal((await runPage(page, p, true)).reason, 'confirmation');
    assert.equal(count, 0);
    content = form;
    assert.equal((await runPage(page, p, true)).uncertain, true);
    assert.equal(count, 1);
    await page.goto(url.replace('888', '999'));
    assert.equal((await advance(page, p)).reason, 'destination');
  },
);
test('reprise après bail expiré, contact refusé et lot supérieur à 50', async () => {
  const profile = { ...defaultProfile, name: 'Alice Test', email: 'alice@example.org' };
  const pdf = Buffer.from('cv');
  db.prepare('insert into cv values(1,?)').run(pdf);
  const rows = Array.from({ length: 53 }, (_, i) => ({
    id: crypto.randomUUID(),
    company: 'Entreprise ' + i,
    kind: 'spontaneous',
    candidateName: profile.name,
    to: 'rh@example.org',
    body: 'Bonjour',
    letter: 'Entreprise ' + i,
    validated: true,
  }));
  const data = {
    profile,
    applications: rows.map((r) => ({ ...r, status: 'ready', email: r.to, description: '' })),
  };
  data.applications[52].emailOptOut = true;
  const revision = sync(data);
  const result = enqueue({
    profile,
    revision,
    items: rows,
    mode: 'smtp',
    approved: true,
    digest: hash(pdf),
    start: Date.now(),
  });
  assert.equal(result.count, 52);
  assert.deepEqual(result.excluded, ['refused']);
  assert.equal(db.prepare('select count(distinct bucket) n from tasks').get().n, 2);
  db.exec("update tasks set lease=1,owner='expired',state='envoi engagé',committed=1,exposed=1 where id=1");
  data.applications[1].email = 'other@example.org';
  sync(data, revision);
  await worker(async () => {
    assert.fail('transmission');
  })();
  assert.deepEqual(
    db
      .prepare('select state from tasks where id<=2 order by id')
      .all()
      .map((row) => row.state),
    ['incertain', 'intervention'],
  );
});
test('pas de reprise aveugle sur rupture DATA, erreur d’authentification ou refus', async () => {
  const work = worker(async (m, cv, sim, guard) => {
    guard('smtp');
    if (m.company === 'Entreprise 2') throw Object.assign(Error(), { code: 'ECONNECTION', command: 'DATA' });
    if (m.company === 'Entreprise 3') throw Object.assign(Error(), { code: 'EAUTH', responseCode: 535 });
    if (m.company === 'Entreprise 4') throw Object.assign(Error(), { responseCode: 550 });
    if (m.company === 'Entreprise 5') throw Object.assign(Error(), { responseCode: 451 });
  });
  for (let i = 0; i < 4; i++) await work();
  assert.deepEqual(
    db
      .prepare('select state,reason from tasks where id between 3 and 6 order by id')
      .all()
      .map((row) => [row.state, row.reason]),
    [
      ['incertain', 'unknown'],
      ['erreur avant transmission', 'auth'],
      ['erreur avant transmission', 'refused'],
      ['attente', 'temporary'],
    ],
  );
});
