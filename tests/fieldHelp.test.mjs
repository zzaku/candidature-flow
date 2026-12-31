import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldResolver } from '../server/fieldHelp.ts';
test('Libellés inconnus, réponses vérifiées, IA limitée au classement des champs', async () => {
  const prompts = [];
  const identify = fieldResolver({ postal: '75000' }, async (_, input) => {
    prompts.push(input);
    return '{"field":"phone"}';
  });
  const key = (attrs, type = 'text') => identify({ attrs, type });
  assert.equal(await key(['Code postal']), 'postal');
  assert.equal(await key(['phone']), 'phone');
  assert.equal(await key(['consentement', 'portable']), 'sensitive');
  assert.equal(await key(['Numéro de portable'], 'checkbox'), 'sensitive');
  assert.equal(await key(['CV'], 'file'), 'cv');
  assert.equal(prompts.length, 0);
  const attrs = ['Numéro de portable', 'contact_3287', 'test@example.org'];
  assert.equal(await key(attrs), 'phone');
  assert.equal(await key(attrs), 'phone');
  assert.equal(prompts.length, 1);
  assert.deepEqual(JSON.parse(prompts[0]), { type: 'text', label: 'numero de portable' });
  assert.equal(await key(['Commune de résidence']), 'unknown');
  assert.equal(await key(['Acceptez-vous de transmettre le CV ?']), 'sensitive');
});
test('Aucune invention en cas de réponse IA invalide ou indisponible', async () => {
  for (const ask of [
    async () => {
      throw Error();
    },
    async () => '{"field":"submit"}',
    async () => '{"field":"city","value":"Paris"}',
  ]) {
    assert.equal(await fieldResolver({}, ask)({ attrs: ['Commune de résidence'], type: 'text' }), 'unknown');
  }
});
