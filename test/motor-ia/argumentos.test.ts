import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { argumentosSesion, esIdDeSesion } from '../../src/motor-ia/argumentos.ts';

const ID = '74e56140-e593-4293-ad3c-c6a518ed7545';

function valor(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

describe('argumentosSesion', () => {
  it('habla stream-json en los dos sentidos y contesta él a los permisos', () => {
    const args = argumentosSesion();
    assert.equal(args[0], '-p');
    assert.equal(valor(args, '--input-format'), 'stream-json');
    assert.equal(valor(args, '--output-format'), 'stream-json');
    assert.ok(args.includes('--verbose'), 'stream-json en -p exige --verbose');
    assert.equal(valor(args, '--permission-prompts'), 'host');
    assert.equal(valor(args, '--permission-prompt-tool'), 'stdio');
    assert.equal(valor(args, '--permission-mode'), 'default');
    assert.ok(!args.includes('--resume'));
  });

  it('pasa modelo, esfuerzo, nombre y carpetas extra', () => {
    const args = argumentosSesion({ modelo: 'opus', esfuerzo: 'high', nombre: 'Refactor SEPA', carpetasExtra: ['/a', '/b'] });
    assert.equal(valor(args, '--model'), 'opus');
    assert.equal(valor(args, '--effort'), 'high');
    assert.equal(valor(args, '--name'), 'Refactor SEPA');
    assert.deepEqual(args.filter((_, i) => args[i - 1] === '--add-dir'), ['/a', '/b']);
  });

  it('reanuda y bifurca con un id válido', () => {
    const args = argumentosSesion({ reanudar: ID, bifurcar: true });
    assert.equal(valor(args, '--resume'), ID);
    assert.ok(args.includes('--fork-session'));
  });

  it('rechaza ids que no son de sesión, para no pasar texto arbitrario al CLI', () => {
    assert.throws(() => argumentosSesion({ reanudar: '--dangerously-skip-permissions' }), /no válido/);
    assert.throws(() => argumentosSesion({ bifurcar: true }), /reanudar/);
    assert.equal(esIdDeSesion(ID), true);
    assert.equal(esIdDeSesion(`${ID} x`), false);
  });
});
