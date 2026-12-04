/**
 * Argumentos con los que Kanri lanza el CLI `claude` instalado en el equipo.
 *
 * Kanri no usa ninguna API ni clave: habla con Claude Code por stream-json
 * en los dos sentidos y responde él mismo a las peticiones de permiso.
 * Comprobado con Claude Code 2.1.336 (fase 0).
 */

export type ModoPermisos = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk' | 'manual';
export type Esfuerzo = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface OpcionesSesion {
  /** Modelo o alias (`opus`, `sonnet`, `haiku`). Sin valor, el que tenga Claude por defecto. */
  readonly modelo?: string;
  readonly esfuerzo?: Esfuerzo;
  readonly modoPermisos?: ModoPermisos;
  /** Id de una sesión existente para seguirla. */
  readonly reanudar?: string;
  /** Al reanudar, crear una sesión nueva a partir de la anterior en vez de continuarla. */
  readonly bifurcar?: boolean;
  /** Nombre visible de la sesión (lista de /resume, app de Claude). */
  readonly nombre?: string;
  /** Carpetas extra a las que puede acceder la sesión. */
  readonly carpetasExtra?: readonly string[];
  /** No guardar la sesión en disco (solo para pruebas). */
  readonly sinHistorial?: boolean;
}

/** Ids de sesión de Claude Code: UUID. Se validan para no pasar texto arbitrario al CLI. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esIdDeSesion(valor: string): boolean {
  return UUID.test(valor);
}

export function argumentosSesion(opciones: OpcionesSesion = {}): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Kanri es quien contesta a los permisos (tarjeta Permitir / Denegar).
    '--permission-prompts', 'host',
    '--permission-prompt-tool', 'stdio',
    '--permission-mode', opciones.modoPermisos ?? 'default',
  ];
  if (opciones.modelo) args.push('--model', opciones.modelo);
  if (opciones.esfuerzo) args.push('--effort', opciones.esfuerzo);
  if (opciones.nombre) args.push('--name', opciones.nombre);
  if (opciones.reanudar !== undefined) {
    if (!esIdDeSesion(opciones.reanudar)) {
      throw new Error(`Id de sesión no válido: ${opciones.reanudar}`);
    }
    args.push('--resume', opciones.reanudar);
    if (opciones.bifurcar) args.push('--fork-session');
  } else if (opciones.bifurcar) {
    throw new Error('Solo se puede bifurcar al reanudar una sesión');
  }
  for (const carpeta of opciones.carpetasExtra ?? []) args.push('--add-dir', carpeta);
  if (opciones.sinHistorial) args.push('--no-session-persistence');
  return args;
}
