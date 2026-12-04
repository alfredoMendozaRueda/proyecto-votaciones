/** Repos de git de prueba generados al vuelo: uno «remoto» (bare) y un clon. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function g(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Kanri Pruebas',
      GIT_AUTHOR_EMAIL: 'pruebas@kanri.invalid',
      GIT_COMMITTER_NAME: 'Kanri Pruebas',
      GIT_COMMITTER_EMAIL: 'pruebas@kanri.invalid',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  });
}

export interface Repos {
  readonly base: string;
  readonly remoto: string;
  readonly pc: string;
  /** Otro clon que hace de «la nube». */
  readonly nube: string;
  borrar(): void;
}

export function crearRepos(): Repos {
  const base = mkdtempSync(join(tmpdir(), 'kanri-repos-'));
  const remoto = join(base, 'remoto.git');
  const pc = join(base, 'pc');
  const nube = join(base, 'nube');
  g(base, 'init', '-q', '--bare', '-b', 'main', remoto);
  g(base, 'clone', '-q', remoto, pc);
  g(pc, 'switch', '-q', '-c', 'main');
  writeFileSync(join(pc, 'precio.js'), 'export const precio = (p) => p.base;\n');
  g(pc, 'add', '-A');
  g(pc, 'commit', '-q', '-m', 'inicio');
  g(pc, 'push', '-q', '-u', 'origin', 'main');
  g(base, 'clone', '-q', remoto, nube);
  return { base, remoto, pc, nube, borrar: () => rmSync(base, { recursive: true, force: true }) };
}

/** Los procesos que lanza Kanri (git) usan la identidad y config de prueba. */
export function entornoGitDePrueba(): void {
  process.env['GIT_AUTHOR_NAME'] = 'Kanri Pruebas';
  process.env['GIT_AUTHOR_EMAIL'] = 'pruebas@kanri.invalid';
  process.env['GIT_COMMITTER_NAME'] = 'Kanri Pruebas';
  process.env['GIT_COMMITTER_EMAIL'] = 'pruebas@kanri.invalid';
  process.env['GIT_CONFIG_GLOBAL'] = '/dev/null';
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
}
