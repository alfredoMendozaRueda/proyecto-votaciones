/**
 * Estado del repositorio que necesita el traspaso, leído con el CLI de git
 * (`status --porcelain=v2 --branch -z`), sin libgit2.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface EstadoRepo {
  /** Rama actual o null si HEAD está suelto. */
  readonly rama: string | null;
  readonly upstream: string | null;
  /** Commits locales que no están en el upstream (null si no hay upstream). */
  readonly porSubir: number | null;
  readonly porBajar: number | null;
  /** Rutas con cambios sin commit (incluye archivos nuevos sin seguimiento). */
  readonly cambios: readonly string[];
  readonly hayConflictos: boolean;
}

/** Interpreta la salida de `git status --porcelain=v2 --branch -z`. */
export function interpretarStatusV2(salida: string): EstadoRepo {
  let rama: string | null = null;
  let upstream: string | null = null;
  let porSubir: number | null = null;
  let porBajar: number | null = null;
  const cambios: string[] = [];
  let hayConflictos = false;

  const trozos = salida.split('\0');
  for (let i = 0; i < trozos.length; i++) {
    const t = trozos[i] ?? '';
    if (!t) continue;
    if (t.startsWith('# branch.head ')) {
      const valor = t.slice('# branch.head '.length);
      rama = valor === '(detached)' ? null : valor;
    } else if (t.startsWith('# branch.upstream ')) {
      upstream = t.slice('# branch.upstream '.length);
    } else if (t.startsWith('# branch.ab ')) {
      const m = /^\+(\d+) -(\d+)$/.exec(t.slice('# branch.ab '.length));
      if (m) {
        porSubir = Number(m[1]);
        porBajar = Number(m[2]);
      }
    } else if (t.startsWith('1 ')) {
      // 1 XY sub mH mI mW hH hI ruta
      cambios.push(t.split(' ').slice(8).join(' '));
    } else if (t.startsWith('2 ')) {
      // 2 XY sub mH mI mW hH hI Xscore ruta \0 ruta_original
      cambios.push(t.split(' ').slice(9).join(' '));
      i++; // la ruta original va en el trozo siguiente
    } else if (t.startsWith('u ')) {
      hayConflictos = true;
      cambios.push(t.split(' ').slice(10).join(' '));
    } else if (t.startsWith('? ')) {
      cambios.push(t.slice(2));
    }
  }
  return { rama, upstream, porSubir, porBajar, cambios, hayConflictos };
}

export async function git(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

export async function leerEstadoRepo(cwd: string): Promise<EstadoRepo> {
  return interpretarStatusV2(await git(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']));
}

export async function urlRemoto(cwd: string, remoto = 'origin'): Promise<string | null> {
  try {
    return (await git(cwd, ['remote', 'get-url', remoto])).trim() || null;
  } catch {
    return null;
  }
}

/** La nube de Claude clona desde GitHub. */
export function esRemotoGitHub(url: string | null): boolean {
  if (!url) return false;
  return /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)[^/]+\/[^/]+?(\.git)?\/?$/.test(url);
}
