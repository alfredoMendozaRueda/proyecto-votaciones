import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { esRemotoGitHub, interpretarStatusV2, leerEstadoRepo } from '../../src/ubicacion/git.ts';
import { crearRepos, entornoGitDePrueba, g, type Repos } from './repos.ts';

describe('interpretarStatusV2', () => {
  it('lee rama, upstream, adelantos y cambios (también renombrados y con espacios)', () => {
    const salida = [
      '# branch.oid 0123456789abcdef0123456789abcdef01234567',
      '# branch.head feature/iva',
      '# branch.upstream origin/feature/iva',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 aaa bbb src/precio.js',
      '2 R. N... 100644 100644 100644 aaa bbb R100 src/nuevo nombre.js',
      'src/viejo.js',
      '? notas del día.md',
      '',
    ].join('\0');
    assert.deepEqual(interpretarStatusV2(salida), {
      rama: 'feature/iva',
      upstream: 'origin/feature/iva',
      porSubir: 2,
      porBajar: 1,
      cambios: ['src/precio.js', 'src/nuevo nombre.js', 'notas del día.md'],
      hayConflictos: false,
    });
  });

  it('HEAD suelto, sin upstream y con conflictos', () => {
    const salida = ['# branch.head (detached)', 'u UU N... 100644 100644 100644 100644 a b c src/carrito.js', ''].join('\0');
    const e = interpretarStatusV2(salida);
    assert.equal(e.rama, null);
    assert.equal(e.upstream, null);
    assert.equal(e.porSubir, null);
    assert.equal(e.hayConflictos, true);
    assert.deepEqual(e.cambios, ['src/carrito.js']);
  });
});

describe('esRemotoGitHub', () => {
  it('acepta https y ssh de GitHub y rechaza el resto', () => {
    assert.ok(esRemotoGitHub('https://github.com/yo/web-tienda.git'));
    assert.ok(esRemotoGitHub('git@github.com:yo/web-tienda.git'));
    assert.ok(esRemotoGitHub('ssh://git@github.com/yo/web-tienda'));
    assert.ok(!esRemotoGitHub('https://gitlab.com/yo/web-tienda.git'));
    assert.ok(!esRemotoGitHub('https://github.com.evil.example/yo/r.git'));
    assert.ok(!esRemotoGitHub('/tmp/remoto.git'));
    assert.ok(!esRemotoGitHub(null));
  });
});

describe('leerEstadoRepo con un repo real', () => {
  let r: Repos;
  before(() => {
    entornoGitDePrueba();
    r = crearRepos();
  });
  after(() => r.borrar());

  it('ve la rama, el upstream y los archivos nuevos dentro de carpetas', async () => {
    mkdirSync(join(r.pc, 'src'));
    writeFileSync(join(r.pc, 'src', 'iva.js'), 'export const IVA = 0.21;\n');
    writeFileSync(join(r.pc, 'precio.js'), 'cambiado\n');
    const e = await leerEstadoRepo(r.pc);
    assert.equal(e.rama, 'main');
    assert.equal(e.upstream, 'origin/main');
    assert.equal(e.porSubir, 0);
    assert.deepEqual([...e.cambios].sort(), ['precio.js', 'src/iva.js']);
    g(r.pc, 'checkout', '-q', '--', 'precio.js');
  });
});
