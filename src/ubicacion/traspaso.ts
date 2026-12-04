/**
 * Traspaso de una sesión entre el PC y la nube de Claude.
 *
 * Lo que viaja es la rama de git y un resumen. Estas funciones son puras:
 * devuelven un plan de pasos (programa + argumentos, sin shell) que la
 * interfaz enseña antes de ejecutarlo, o un bloqueo explicado.
 *
 * Flags comprobados en Claude Code 2.1.336: `--cloud [descripcion|id|url]`
 * crea una sesión en la nube; `--teleport [sesion]` la trae al equipo.
 */
import type { EstadoRepo } from './git.ts';

export type Ubicacion = 'pc' | 'nube';

export interface Paso {
  readonly programa: 'git' | 'claude';
  readonly args: readonly string[];
  /** Qué hace, en una línea, para enseñarlo antes de ejecutar. */
  readonly explicacion: string;
  /** Necesita una terminal (TUI interactiva) en vez de ejecutarse en segundo plano. */
  readonly interactivo?: boolean;
}

export interface Plan {
  readonly ok: true;
  readonly pasos: readonly Paso[];
  /** Pasos que cambian algo y conviene confirmar (commit, push, stash). */
  readonly confirmar: readonly string[];
  readonly rama: string;
}

export interface Bloqueo {
  readonly ok: false;
  readonly motivo: string;
}

export interface DatosResumen {
  readonly titulo: string;
  readonly objetivo: string;
  readonly hecho: string | null;
  readonly pendiente: string | null;
  readonly archivos: readonly string[];
}

const RAMAS_PROTEGIDAS = new Set(['main', 'master', 'develop', 'trunk']);

/** `Refactor de pagos SEPA` → `kanri/refactor-de-pagos-sepa`. */
export function ramaParaSesion(titulo: string): string {
  const slug = titulo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return `kanri/${slug || 'sesion'}`;
}

/** Texto con el que arranca la sesión de la nube: tiene que bastar para seguir sin el PC. */
export function resumenDeTraspaso(d: DatosResumen, rama: string): string {
  const lineas = [
    `Continúa una sesión que empezó en el PC: «${d.titulo}».`,
    '',
    `Trabaja en la rama \`${rama}\`, que ya está subida a GitHub. No trabajes en otra rama.`,
    '',
    `Objetivo: ${d.objetivo.trim()}`,
  ];
  if (d.hecho?.trim()) lineas.push(`Hecho hasta ahora: ${d.hecho.trim()}`);
  if (d.pendiente?.trim()) lineas.push(`Pendiente: ${d.pendiente.trim()}`);
  if (d.archivos.length) {
    const lista = d.archivos.slice(0, 20).map((a) => `- ${a}`);
    if (d.archivos.length > 20) lista.push(`- … y ${d.archivos.length - 20} más`);
    lineas.push('', 'Archivos tocados:', ...lista);
  }
  lineas.push('', 'Antes de seguir, lee el último commit de la rama para ver el estado.');
  return lineas.join('\n');
}

export interface OpcionesPcANube {
  readonly repo: EstadoRepo;
  readonly remotoEsGitHub: boolean;
  readonly resumen: DatosResumen;
}

export function planPcANube({ repo, remotoEsGitHub, resumen }: OpcionesPcANube): Plan | Bloqueo {
  if (!remotoEsGitHub) {
    return { ok: false, motivo: 'La nube de Claude trabaja sobre GitHub: este repositorio no tiene un remoto origin en GitHub.' };
  }
  if (repo.rama === null) {
    return { ok: false, motivo: 'HEAD está suelto (sin rama). Crea o cambia a una rama antes de pasar la sesión a la nube.' };
  }
  if (repo.hayConflictos) {
    return { ok: false, motivo: 'Hay un merge o rebase a medias con conflictos. Resuélvelo antes del traspaso.' };
  }

  const pasos: Paso[] = [];
  const confirmar: string[] = [];
  let rama = repo.rama;

  if (RAMAS_PROTEGIDAS.has(rama)) {
    rama = ramaParaSesion(resumen.titulo);
    pasos.push({ programa: 'git', args: ['switch', '-c', rama], explicacion: `Crear la rama ${rama} (nunca se trabaja en ${repo.rama} desde la nube)` });
  }
  if (repo.cambios.length > 0) {
    pasos.push({ programa: 'git', args: ['add', '-A'], explicacion: `Añadir ${repo.cambios.length} archivo(s) con cambios` });
    pasos.push({
      programa: 'git',
      args: ['commit', '-m', `WIP: traspaso a la nube (${resumen.titulo})`],
      explicacion: 'Guardar el trabajo a medias en un commit WIP',
    });
    confirmar.push(`Commit WIP con ${repo.cambios.length} archivo(s) en ${rama}`);
  }
  const sinUpstream = repo.upstream === null || rama !== repo.rama;
  if (sinUpstream || (repo.porSubir ?? 0) > 0 || repo.cambios.length > 0) {
    pasos.push({ programa: 'git', args: ['push', '-u', 'origin', rama], explicacion: `Subir ${rama} a GitHub` });
    confirmar.push(`Push de ${rama} a origin`);
  }
  pasos.push({
    programa: 'claude',
    args: ['--cloud', resumenDeTraspaso(resumen, rama)],
    explicacion: 'Crear la sesión en la nube con el resumen',
  });
  return { ok: true, pasos, confirmar, rama };
}

/** Ids de sesión en la nube (`session_…`) o su enlace de claude.ai. */
export function esSesionDeNube(valor: string): boolean {
  return /^session_[A-Za-z0-9]{8,}$/.test(valor) || /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,}\/?$/.test(valor);
}

export interface OpcionesNubeAPc {
  readonly repo: EstadoRepo;
  readonly sesionNube: string;
  readonly ramaNube: string;
  /** Qué hacer con los cambios locales sin commit si los hay. */
  readonly siHayCambios?: 'stash' | 'worktree';
  /** Carpeta para el worktree (si se elige worktree). */
  readonly carpetaWorktree?: string;
}

export function planNubeAPc(o: OpcionesNubeAPc): Plan | Bloqueo {
  if (!esSesionDeNube(o.sesionNube)) {
    return { ok: false, motivo: `No parece una sesión de la nube: ${o.sesionNube}` };
  }
  if (!/^[\w./-]+$/.test(o.ramaNube) || o.ramaNube.startsWith('-') || o.ramaNube.includes('..')) {
    return { ok: false, motivo: `Nombre de rama no válido: ${o.ramaNube}` };
  }
  if (o.repo.hayConflictos) {
    return { ok: false, motivo: 'Hay un merge o rebase a medias con conflictos. Resuélvelo antes de traer la sesión.' };
  }
  const pasos: Paso[] = [
    { programa: 'git', args: ['fetch', 'origin', o.ramaNube], explicacion: `Bajar la rama ${o.ramaNube}` },
  ];
  const confirmar: string[] = [];
  const hayCambios = o.repo.cambios.length > 0 && o.repo.rama !== o.ramaNube;

  if (hayCambios && !o.siHayCambios) {
    return {
      ok: false,
      motivo: `Tienes ${o.repo.cambios.length} archivo(s) sin commit en ${o.repo.rama ?? 'HEAD'}. Elige guardarlos aparte (stash) o abrir la sesión en un worktree nuevo.`,
    };
  }
  if (hayCambios && o.siHayCambios === 'worktree') {
    if (!o.carpetaWorktree) return { ok: false, motivo: 'Falta la carpeta del worktree' };
    pasos.push({
      programa: 'git',
      args: ['worktree', 'add', o.carpetaWorktree, o.ramaNube],
      explicacion: `Abrir ${o.ramaNube} en un worktree aparte; tus cambios no se tocan`,
    });
  } else {
    if (hayCambios) {
      pasos.push({
        programa: 'git',
        args: ['stash', 'push', '--include-untracked', '-m', `kanri: antes de traer ${o.ramaNube}`],
        explicacion: 'Guardar tus cambios sin commit en un stash',
      });
      confirmar.push(`Stash de ${o.repo.cambios.length} archivo(s)`);
    }
    if (o.repo.rama !== o.ramaNube) {
      pasos.push({ programa: 'git', args: ['switch', o.ramaNube], explicacion: `Cambiar a ${o.ramaNube}` });
    }
    pasos.push({ programa: 'git', args: ['merge', '--ff-only', `origin/${o.ramaNube}`], explicacion: 'Ponerla al día con lo que hizo la nube' });
  }
  pasos.push({
    programa: 'claude',
    args: ['--teleport', o.sesionNube],
    explicacion: 'Seguir la conversación en este equipo',
    interactivo: true,
  });
  return { ok: true, pasos, confirmar, rama: o.ramaNube };
}

export interface SesionVisible {
  readonly id: string;
  readonly ubicacion: Ubicacion;
  readonly estado: string;
}

/** Al cerrar Kanri o apagar: sesiones del PC que se cortarían y conviene ofrecer pasar a la nube. */
export function sesionesQueSeCortarian(sesiones: readonly SesionVisible[]): SesionVisible[] {
  return sesiones.filter((s) => s.ubicacion === 'pc' && (s.estado === 'working' || s.estado === 'needs_input'));
}
