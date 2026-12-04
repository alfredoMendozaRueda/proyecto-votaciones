/**
 * Traspasos completos contra repos de git reales (un remoto bare hace de
 * GitHub) y un `claude` falso que apunta con qué argumentos lo llamaron.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, before, beforeEach, describe, it } from 'node:test';
import { leerEstadoRepo } from '../../src/ubicacion/git.ts';
import { ejecutarPlan } from '../../src/ubicacion/ejecutar.ts';
import { planNubeAPc, planPcANube, type Plan } from '../../src/ubicacion/traspaso.ts';
import { crearRepos, entornoGitDePrueba, g, type Repos } from './repos.ts';

const resumen = { titulo: 'Precios con IVA', objetivo: 'IVA en la ficha', hecho: null, pendiente: null, archivos: [] };
const SESION = 'session_01Y9SwYesrpm42FA6ARHbVpS';

describe('ejecutarPlan con repos reales', () => {
  let r: Repos;
  let llamadas: string;
  let claudeFalso: string[];

  before(() => entornoGitDePrueba());
  beforeEach(() => {
    r = crearRepos();
    llamadas = join(r.base, 'llamadas.json');
    const script = join(r.base, 'claude-falso.mjs');
    writeFileSync(script, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(llamadas)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
    claudeFalso = [process.execPath, script];
  });
  afterEach(() => r.borrar());

  function llamadasAClaude(): string[][] {
    try {
      return readFileSync(llamadas, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]);
    } catch {
      return [];
    }
  }

  it('PC → nube desde main con cambios: rama nueva, commit WIP, push y sesión en la nube', async () => {
    writeFileSync(join(r.pc, 'precio.js'), 'export const precio = (p) => p.base * 1.21;\n');
    writeFileSync(join(r.pc, 'nuevo.js'), 'nuevo\n');
    const p = planPcANube({ repo: await leerEstadoRepo(r.pc), remotoEsGitHub: true, resumen });
    assert.ok(p.ok);
    const res = await ejecutarPlan(p, { cwd: r.pc, programas: { claude: claudeFalso } });
    assert.ok(res.ok, res.fallo?.error);

    // La rama de la sesión está en el «GitHub» con el trabajo a medias.
    const ramas = g(r.remoto, 'branch', '--list');
    assert.match(ramas, /kanri\/precios-con-iva/);
    assert.match(g(r.remoto, 'log', '-1', '--format=%s', 'kanri/precios-con-iva'), /WIP: traspaso a la nube/);
    assert.equal(g(r.remoto, 'log', '-1', '--format=%s', 'main').trim(), 'inicio', 'main no se toca');

    const [args] = llamadasAClaude();
    assert.equal(args?.[0], '--cloud');
    assert.match(args?.[1] ?? '', /rama `kanri\/precios-con-iva`/);
  });

  it('nube → PC con cambios locales guardados en stash: trae el trabajo sin perder nada', async () => {
    // La «nube» trabaja en una rama y la sube.
    g(r.nube, 'switch', '-q', '-c', 'kanri/iva');
    writeFileSync(join(r.nube, 'precio.js'), 'export const precio = (p) => p.base * 1.21;\n');
    g(r.nube, 'commit', '-q', '-am', 'IVA desde la nube');
    g(r.nube, 'push', '-q', '-u', 'origin', 'kanri/iva');

    // En el PC hay cambios sin commit en otro archivo.
    writeFileSync(join(r.pc, 'notas.md'), 'mis notas\n');
    const p = planNubeAPc({ repo: await leerEstadoRepo(r.pc), sesionNube: SESION, ramaNube: 'kanri/iva', siHayCambios: 'stash' });
    assert.ok(p.ok, p.ok ? '' : p.motivo);
    const res = await ejecutarPlan(p as Plan, { cwd: r.pc, programas: { claude: claudeFalso } });
    assert.ok(res.ok, res.fallo?.error);

    assert.equal(g(r.pc, 'branch', '--show-current').trim(), 'kanri/iva');
    assert.match(readFileSync(join(r.pc, 'precio.js'), 'utf8'), /1\.21/);
    assert.match(g(r.pc, 'stash', 'list'), /kanri: antes de traer kanri\/iva/);
    // El teleport es interactivo: no se ejecuta aquí, se abre en la terminal.
    assert.deepEqual(res.enTerminal.map((x) => x.args), [['--teleport', SESION]]);
    assert.deepEqual(llamadasAClaude(), []);
  });

  it('nube → PC en worktree: la carpeta actual queda intacta', async () => {
    g(r.nube, 'switch', '-q', '-c', 'kanri/iva');
    writeFileSync(join(r.nube, 'precio.js'), 'nube\n');
    g(r.nube, 'commit', '-q', '-am', 'desde la nube');
    g(r.nube, 'push', '-q', '-u', 'origin', 'kanri/iva');
    writeFileSync(join(r.pc, 'precio.js'), 'local sin commit\n');

    const carpeta = join(r.base, 'pc-iva');
    const p = planNubeAPc({ repo: await leerEstadoRepo(r.pc), sesionNube: SESION, ramaNube: 'kanri/iva', siHayCambios: 'worktree', carpetaWorktree: carpeta });
    assert.ok(p.ok);
    const res = await ejecutarPlan(p as Plan, { cwd: r.pc });
    assert.ok(res.ok, res.fallo?.error);
    assert.equal(readFileSync(join(r.pc, 'precio.js'), 'utf8'), 'local sin commit\n');
    assert.equal(readFileSync(join(carpeta, 'precio.js'), 'utf8'), 'nube\n');
  });

  it('si un paso falla, para y dice cuál', async () => {
    const p = planNubeAPc({ repo: await leerEstadoRepo(r.pc), sesionNube: SESION, ramaNube: 'no-existe' });
    assert.ok(p.ok);
    const res = await ejecutarPlan(p as Plan, { cwd: r.pc });
    assert.equal(res.ok, false);
    assert.deepEqual(res.fallo?.paso.args.slice(0, 2), ['fetch', 'origin']);
    assert.match(res.fallo?.error ?? '', /no-existe/);
    assert.equal(res.hechos.length, 0);
  });
});
