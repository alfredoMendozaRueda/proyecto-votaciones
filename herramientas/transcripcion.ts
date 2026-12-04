/**
 * Formato de las transcripciones grabadas del CLI y limpieza antes de
 * guardarlas en el repositorio (sin rutas del equipo, sin la lista de
 * skills del usuario, sin datos de uso de la cuenta).
 */

export interface LineaTranscripcion {
  /** `entra`: lo que Kanri escribe al CLI. `sale`: lo que el CLI devuelve. */
  readonly k: 'entra' | 'sale';
  readonly e: Record<string, unknown>;
}

const LISTAS_DE_INIT = ['tools', 'mcp_servers', 'slash_commands', 'terminal_slash_commands', 'agents', 'skills', 'plugins', 'capabilities'];

function reemplazarRutas(valor: unknown, cwd: string): unknown {
  if (typeof valor === 'string') {
    return valor.split(cwd).join('/proyecto').replace(/\/tmp\/[^\s"']*/g, '/tmp/…');
  }
  if (Array.isArray(valor)) return valor.map((v) => reemplazarRutas(v, cwd));
  if (typeof valor === 'object' && valor !== null) {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, reemplazarRutas(v, cwd)]));
  }
  return valor;
}

/** Devuelve la línea limpia o null si no merece la pena guardarla. */
export function limpiar(linea: LineaTranscripcion, cwd: string): LineaTranscripcion | null {
  const e = { ...linea.e };
  const tipo = e['type'];
  if (tipo === 'rate_limit_event' || tipo === 'active_goal' || tipo === 'autocompact_state') return null;
  if (tipo === 'stream_event') {
    const ev = e['event'] as Record<string, unknown> | undefined;
    if (!ev || ev['type'] !== 'content_block_delta') return null;
  }
  if (tipo === 'system' && e['subtype'] === 'init') {
    for (const clave of LISTAS_DE_INIT) if (clave in e) e[clave] = [];
    delete e['scratchpad_path'];
  }
  if (linea.k === 'sale' && tipo === 'control_response') {
    const r = e['response'] as Record<string, unknown> | undefined;
    if (r && typeof r['request_id'] === 'string' && r['request_id'].startsWith('kanri-init-')) {
      e['response'] = { subtype: r['subtype'], request_id: r['request_id'], response: {} };
    }
  }
  if (tipo === 'result') {
    for (const clave of ['usage', 'modelUsage', 'time_to_request_phases_ms', 'subagent_stats']) delete e[clave];
  }
  return { k: linea.k, e: reemplazarRutas(e, cwd) as Record<string, unknown> };
}
