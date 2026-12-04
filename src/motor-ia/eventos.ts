/**
 * Traduce cada línea de stream-json del CLI `claude` a un evento de Kanri.
 *
 * Es el único sitio que conoce el formato del CLI (riesgo: cambia entre
 * versiones). Lo que no se reconoce se devuelve como `ignorado` en vez de
 * fallar, para que una versión nueva del CLI no rompa la interfaz.
 */

export interface UsoHerramienta {
  readonly id: string;
  readonly nombre: string;
  readonly entrada: Readonly<Record<string, unknown>>;
}

export type EventoMotor =
  | {
      readonly tipo: 'inicio';
      readonly sesionId: string;
      readonly modelo: string;
      readonly cwd: string;
      readonly modoPermisos: string;
      readonly version: string | null;
    }
  | { readonly tipo: 'pensando' }
  | { readonly tipo: 'texto'; readonly delta: string; readonly subagente: string | null }
  | {
      readonly tipo: 'mensaje';
      readonly texto: string;
      readonly herramientas: readonly UsoHerramienta[];
      readonly subagente: string | null;
    }
  | {
      readonly tipo: 'resultado_herramienta';
      readonly usoId: string;
      readonly error: boolean;
      readonly contenido: string;
      readonly subagente: string | null;
    }
  | {
      readonly tipo: 'permiso';
      readonly peticionId: string;
      readonly herramienta: string;
      readonly entrada: Readonly<Record<string, unknown>>;
      readonly descripcion: string | null;
      readonly ruta: string | null;
    }
  | { readonly tipo: 'resumen'; readonly texto: string; readonly pideAccion: boolean }
  | { readonly tipo: 'respuesta_control'; readonly peticionId: string; readonly ok: boolean }
  | {
      readonly tipo: 'fin';
      readonly ok: boolean;
      readonly sesionId: string;
      readonly texto: string | null;
      readonly costeUsd: number | null;
      readonly duracionMs: number | null;
      readonly turnos: number | null;
      readonly permisosDenegados: number;
    }
  | { readonly tipo: 'ignorado'; readonly original: string };

type Objeto = Record<string, unknown>;

function esObjeto(v: unknown): v is Objeto {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function texto(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}
function numero(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Devuelve cero, uno o varios eventos por línea (un mensaje de usuario puede traer varios resultados). */
export function interpretarLinea(linea: string): EventoMotor[] {
  const limpia = linea.trim();
  if (!limpia) return [];
  let crudo: unknown;
  try {
    crudo = JSON.parse(limpia);
  } catch {
    return [{ tipo: 'ignorado', original: limpia.slice(0, 200) }];
  }
  if (!esObjeto(crudo)) return [{ tipo: 'ignorado', original: limpia.slice(0, 200) }];
  return interpretarEvento(crudo);
}

export function interpretarEvento(e: Objeto): EventoMotor[] {
  const subagente = texto(e['parent_tool_use_id']);
  switch (e['type']) {
    case 'system':
      return interpretarSistema(e);
    case 'stream_event': {
      const ev = e['event'];
      if (!esObjeto(ev) || ev['type'] !== 'content_block_delta' || !esObjeto(ev['delta'])) return [];
      const delta = ev['delta'];
      if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string') {
        return [{ tipo: 'texto', delta: delta['text'], subagente }];
      }
      return [];
    }
    case 'assistant': {
      const contenido = esObjeto(e['message']) ? e['message']['content'] : null;
      if (!Array.isArray(contenido)) return [];
      let txt = '';
      const herramientas: UsoHerramienta[] = [];
      for (const bloque of contenido) {
        if (!esObjeto(bloque)) continue;
        if (bloque['type'] === 'text' && typeof bloque['text'] === 'string') txt += bloque['text'];
        if (bloque['type'] === 'tool_use') {
          herramientas.push({
            id: texto(bloque['id']) ?? '',
            nombre: texto(bloque['name']) ?? '?',
            entrada: esObjeto(bloque['input']) ? bloque['input'] : {},
          });
        }
      }
      return [{ tipo: 'mensaje', texto: txt, herramientas, subagente }];
    }
    case 'user': {
      const contenido = esObjeto(e['message']) ? e['message']['content'] : null;
      if (!Array.isArray(contenido)) return [];
      const salida: EventoMotor[] = [];
      for (const bloque of contenido) {
        if (!esObjeto(bloque) || bloque['type'] !== 'tool_result') continue;
        salida.push({
          tipo: 'resultado_herramienta',
          usoId: texto(bloque['tool_use_id']) ?? '',
          error: bloque['is_error'] === true,
          contenido: contenidoComoTexto(bloque['content']),
          subagente,
        });
      }
      return salida;
    }
    case 'control_request': {
      const peticion = e['request'];
      const id = texto(e['request_id']);
      if (!esObjeto(peticion) || !id || peticion['subtype'] !== 'can_use_tool') {
        return [{ tipo: 'ignorado', original: `control_request:${esObjeto(peticion) ? String(peticion['subtype']) : '?'}` }];
      }
      return [{
        tipo: 'permiso',
        peticionId: id,
        herramienta: texto(peticion['tool_name']) ?? '?',
        entrada: esObjeto(peticion['input']) ? peticion['input'] : {},
        descripcion: texto(peticion['description']),
        ruta: texto(peticion['blocked_path']),
      }];
    }
    case 'control_response': {
      const r = e['response'];
      if (!esObjeto(r)) return [];
      return [{ tipo: 'respuesta_control', peticionId: texto(r['request_id']) ?? '', ok: r['subtype'] === 'success' }];
    }
    case 'result':
      return [{
        tipo: 'fin',
        ok: e['is_error'] !== true && e['subtype'] === 'success',
        sesionId: texto(e['session_id']) ?? '',
        texto: texto(e['result']),
        costeUsd: numero(e['total_cost_usd']),
        duracionMs: numero(e['duration_ms']),
        turnos: numero(e['num_turns']),
        permisosDenegados: Array.isArray(e['permission_denials']) ? e['permission_denials'].length : 0,
      }];
    default:
      return [{ tipo: 'ignorado', original: String(e['type']) }];
  }
}

function interpretarSistema(e: Objeto): EventoMotor[] {
  switch (e['subtype']) {
    case 'init':
      return [{
        tipo: 'inicio',
        sesionId: texto(e['session_id']) ?? '',
        modelo: texto(e['model']) ?? '',
        cwd: texto(e['cwd']) ?? '',
        modoPermisos: texto(e['permissionMode']) ?? 'default',
        version: texto(e['claude_code_version']),
      }];
    case 'status':
      return e['status'] === 'requesting' ? [{ tipo: 'pensando' }] : [];
    case 'task_summary': {
      const detalle = texto(e['detail']);
      return detalle ? [{ tipo: 'resumen', texto: detalle, pideAccion: false }] : [];
    }
    case 'post_turn_summary': {
      const detalle = texto(e['status_detail']);
      const accion = texto(e['needs_action']);
      return detalle ? [{ tipo: 'resumen', texto: detalle, pideAccion: Boolean(accion) }] : [];
    }
    default:
      return [{ tipo: 'ignorado', original: `system:${String(e['subtype'])}` }];
  }
}

function contenidoComoTexto(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c
      .map((b) => (esObjeto(b) && typeof b['text'] === 'string' ? b['text'] : ''))
      .join('');
  }
  return '';
}
