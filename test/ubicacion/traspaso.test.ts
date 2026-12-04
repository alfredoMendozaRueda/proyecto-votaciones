import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EstadoRepo } from '../../src/ubicacion/git.ts';
import {
  esSesionDeNube,
  planNubeAPc,
  planPcANube,
  ramaParaSesion,
  resumenDeTraspaso,
  sesionesQueSeCortarian,
  type Plan,
} from '../../src/ubicacion/traspaso.ts';

const repo = (cambios: Partial<EstadoRepo> = {}): EstadoRepo => ({
  rama: 'feature/iva',
  upstream: 'origin/feature/iva',
  porSubir: 0,
  porBajar: 0,
  cambios: [],
  hayConflictos: false,
  ...cambios,
});

const resumen = {
  titulo: 'Precios con IVA en la ficha',
  objetivo: 'Mostrar el precio con IVA en la ficha de producto',
  hecho: 'precioFinal calcula el IVA por categoría',
  pendiente: 'Ficha.vue y sus tests',
  archivos: ['src/tienda/precio.js'],
};

function comandos(p: Plan): string[] {
  return p.pasos.map((x) => `${x.programa} ${x.args[0]}`);
}

function plan(resultado: ReturnType<typeof planPcANube>): Plan {
  assert.ok(resultado.ok, resultado.ok ? '' : resultado.motivo);
  return resultado;
}

describe('ramaParaSesion', () => {
  it('genera nombres de rama limpios desde el título', () => {
    assert.equal(ramaParaSesion('Refactor de pagos SEPA'), 'kanri/refactor-de-pagos-sepa');
    assert.equal(ramaParaSesion('¡Carrito vacío al pagar!'), 'kanri/carrito-vacio-al-pagar');
    assert.equal(ramaParaSesion('???'), 'kanri/sesion');
    assert.ok(ramaParaSesion('x'.repeat(200)).length <= 'kanri/'.length + 48);
  });
});

describe('planPcANube', () => {
  it('rama ya subida y sin cambios: solo crea la sesión en la nube', () => {
    const p = plan(planPcANube({ repo: repo(), remotoEsGitHub: true, resumen }));
    assert.deepEqual(comandos(p), ['claude --cloud']);
    assert.deepEqual(p.confirmar, []);
  });

  it('con cambios: commit WIP y push, y pide confirmación de ambos', () => {
    const p = plan(planPcANube({ repo: repo({ cambios: ['a.js', 'b.js'] }), remotoEsGitHub: true, resumen }));
    assert.deepEqual(comandos(p), ['git add', 'git commit', 'git push', 'claude --cloud']);
    assert.equal(p.confirmar.length, 2);
    assert.match(p.pasos[1]?.args.join(' ') ?? '', /WIP: traspaso a la nube/);
  });

  it('commits sin subir o sin upstream: hace push', () => {
    assert.deepEqual(comandos(plan(planPcANube({ repo: repo({ porSubir: 3 }), remotoEsGitHub: true, resumen }))), ['git push', 'claude --cloud']);
    assert.deepEqual(comandos(plan(planPcANube({ repo: repo({ upstream: null, porSubir: null }), remotoEsGitHub: true, resumen }))), ['git push', 'claude --cloud']);
  });

  it('nunca trabaja en main desde la nube: crea una rama para la sesión', () => {
    const p = plan(planPcANube({ repo: repo({ rama: 'main', upstream: 'origin/main', cambios: ['a.js'] }), remotoEsGitHub: true, resumen }));
    assert.equal(p.rama, 'kanri/precios-con-iva-en-la-ficha');
    assert.deepEqual(p.pasos[0]?.args, ['switch', '-c', 'kanri/precios-con-iva-en-la-ficha']);
    assert.ok(p.pasos.some((x) => x.args.join(' ') === 'push -u origin kanri/precios-con-iva-en-la-ficha'));
  });

  it('el resumen de la nube nombra la rama y el objetivo', () => {
    const p = plan(planPcANube({ repo: repo(), remotoEsGitHub: true, resumen }));
    const texto = p.pasos.at(-1)?.args[1] ?? '';
    assert.match(texto, /rama `feature\/iva`/);
    assert.match(texto, /Objetivo: Mostrar el precio con IVA/);
    assert.match(texto, /Pendiente: Ficha\.vue/);
    assert.match(texto, /- src\/tienda\/precio\.js/);
  });

  it('se bloquea sin GitHub, con HEAD suelto o con conflictos, y lo explica', () => {
    const casos = [
      planPcANube({ repo: repo(), remotoEsGitHub: false, resumen }),
      planPcANube({ repo: repo({ rama: null }), remotoEsGitHub: true, resumen }),
      planPcANube({ repo: repo({ hayConflictos: true }), remotoEsGitHub: true, resumen }),
    ];
    assert.deepEqual(casos.map((c) => c.ok), [false, false, false]);
    for (const c of casos) assert.ok(!c.ok && c.motivo.length > 20);
  });
});

describe('resumenDeTraspaso', () => {
  it('limita la lista de archivos', () => {
    const archivos = Array.from({ length: 25 }, (_, i) => `f${i}.js`);
    const texto = resumenDeTraspaso({ ...resumen, archivos }, 'r');
    assert.match(texto, /… y 5 más/);
    assert.ok(!texto.includes('f24.js'));
  });
});

describe('planNubeAPc', () => {
  const sesionNube = 'session_01Y9SwYesrpm42FA6ARHbVpS';

  it('sin cambios locales: fetch, switch, ponerse al día y teleport en terminal', () => {
    const p = planNubeAPc({ repo: repo({ rama: 'main' }), sesionNube, ramaNube: 'kanri/iva' });
    assert.ok(p.ok);
    assert.deepEqual(comandos(p), ['git fetch', 'git switch', 'git merge', 'claude --teleport']);
    assert.equal(p.pasos.at(-1)?.interactivo, true);
  });

  it('con cambios locales sin elegir qué hacer: se bloquea en vez de pisarlos', () => {
    const p = planNubeAPc({ repo: repo({ rama: 'main', cambios: ['x.js'] }), sesionNube, ramaNube: 'kanri/iva' });
    assert.ok(!p.ok);
    assert.match(p.ok ? '' : p.motivo, /stash|worktree/);
  });

  it('con cambios y stash: los guarda antes de cambiar de rama', () => {
    const p = planNubeAPc({ repo: repo({ rama: 'main', cambios: ['x.js'] }), sesionNube, ramaNube: 'kanri/iva', siHayCambios: 'stash' });
    assert.ok(p.ok);
    assert.deepEqual(comandos(p), ['git fetch', 'git stash', 'git switch', 'git merge', 'claude --teleport']);
    assert.equal(p.confirmar.length, 1);
  });

  it('con cambios y worktree: no toca la carpeta actual', () => {
    const p = planNubeAPc({
      repo: repo({ rama: 'main', cambios: ['x.js'] }),
      sesionNube,
      ramaNube: 'kanri/iva',
      siHayCambios: 'worktree',
      carpetaWorktree: '/proyectos/tienda-iva',
    });
    assert.ok(p.ok);
    assert.deepEqual(comandos(p), ['git fetch', 'git worktree', 'claude --teleport']);
  });

  it('valida la sesión y la rama antes de pasarlas a git o al CLI', () => {
    assert.ok(!planNubeAPc({ repo: repo(), sesionNube: '--help', ramaNube: 'x' }).ok);
    assert.ok(!planNubeAPc({ repo: repo(), sesionNube, ramaNube: '--upload-pack=evil' }).ok);
    assert.ok(!planNubeAPc({ repo: repo(), sesionNube, ramaNube: 'a/../b' }).ok);
    assert.ok(esSesionDeNube(`https://claude.ai/code/${sesionNube}`));
    assert.ok(!esSesionDeNube('session_x; rm -rf /'));
  });
});

describe('sesionesQueSeCortarian', () => {
  it('solo las del PC que están trabajando o esperando', () => {
    const r = sesionesQueSeCortarian([
      { id: 'a', ubicacion: 'pc', estado: 'working' },
      { id: 'b', ubicacion: 'pc', estado: 'needs_input' },
      { id: 'c', ubicacion: 'pc', estado: 'idle' },
      { id: 'd', ubicacion: 'nube', estado: 'working' },
    ]);
    assert.deepEqual(r.map((s) => s.id), ['a', 'b']);
  });
});
