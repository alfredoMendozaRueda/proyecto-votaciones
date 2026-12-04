/**
 * Graba transcripciones reales del CLI `claude` para las pruebas.
 *
 *   node herramientas/grabar-transcripcion.ts [escenario...]
 *
 * Gasta muy poco (modelo haiku, respuestas de una palabra) y escribe en
 * test/transcripciones/<escenario>.jsonl. Sirve también para comprobar que
 * una versión nueva del CLI sigue hablando el mismo formato.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProcesoClaude } from '../src/motor-ia/proceso.ts';
import type { OpcionesSesion } from '../src/motor-ia/argumentos.ts';
import { limpiar, type LineaTranscripcion } from './transcripcion.ts';

const DESTINO = new URL('../test/transcripciones/', import.meta.url);

interface Resultado {
  readonly lineas: LineaTranscripcion[];
  readonly proceso: ProcesoClaude;
}

async function conversar(
  cwd: string,
  opciones: OpcionesSesion,
  mensaje: string,
  responder: 'permitir' | 'denegar' = 'permitir',
): Promise<Resultado> {
  const lineas: LineaTranscripcion[] = [];
  const proceso = new ProcesoClaude({
    cwd,
    opciones: { modelo: 'haiku', ...opciones },
    alTrafico: (k, linea) => {
      try {
        lineas.push({ k, e: JSON.parse(linea) as Record<string, unknown> });
      } catch {
        // líneas que no son JSON: no se graban
      }
    },
  });
  proceso.alSuceso((s) => {
    if (s.tipo === 'permiso') {
      // Responder en el siguiente tick, como haría la interfaz.
      setImmediate(() => (responder === 'permitir' ? proceso.permitir(s.peticionId) : proceso.denegar(s.peticionId)));
    }
    if (s.tipo === 'fin') void proceso.cerrar();
  });
  proceso.iniciar();
  proceso.enviar(mensaje);
  const codigo = await proceso.terminado();
  if (codigo !== 0) throw new Error(`claude terminó con código ${codigo}: ${proceso.errores}`);
  return { lineas, proceso };
}

function guardar(nombre: string, lineas: LineaTranscripcion[], cwd: string): void {
  const limpias = lineas.map((l) => limpiar(l, cwd)).filter((l) => l !== null);
  writeFileSync(new URL(`${nombre}.jsonl`, DESTINO), limpias.map((l) => JSON.stringify(l)).join('\n') + '\n');
  console.log(`${nombre}: ${limpias.length} líneas`);
}

const escenarios: Record<string, (cwd: string) => Promise<void>> = {
  async texto(cwd) {
    const r = await conversar(cwd, { sinHistorial: true }, 'Responde solo con la palabra: hola');
    guardar('texto', r.lineas, cwd);
  },
  async 'permiso-permitido'(cwd) {
    const r = await conversar(
      cwd,
      { sinHistorial: true },
      'Ejecuta con la herramienta Bash exactamente: echo kanri > prueba.txt . Después responde solo "hecho".',
    );
    const contenido = readFileSync(join(cwd, 'prueba.txt'), 'utf8').trim();
    if (contenido !== 'kanri') throw new Error(`El comando no se ejecutó (prueba.txt: ${contenido})`);
    guardar('permiso-permitido', r.lineas, cwd);
  },
  async 'permiso-denegado'(cwd) {
    const r = await conversar(
      cwd,
      { sinHistorial: true },
      'Ejecuta con la herramienta Bash exactamente: echo kanri > denegado.txt . Si no puedes, responde solo "no".',
      'denegar',
    );
    guardar('permiso-denegado', r.lineas, cwd);
  },
  async reanudar(cwd) {
    const primera = await conversar(cwd, {}, 'Recuerda la palabra clave: grulla. Responde solo "ok".');
    const id = primera.proceso.estado.sesionId;
    if (!id) throw new Error('La primera conversación no devolvió id de sesión');
    const segunda = await conversar(cwd, { reanudar: id }, '¿Cuál era la palabra clave? Responde solo la palabra.');
    const respuesta = segunda.proceso.estado.ultimoTexto ?? '';
    if (!/grulla/i.test(respuesta)) throw new Error(`Al reanudar no recordó la palabra: ${respuesta}`);
    guardar('reanudar', segunda.lineas, cwd);
  },
};

const pedidos = process.argv.slice(2);
for (const nombre of pedidos.length ? pedidos : Object.keys(escenarios)) {
  const escenario = escenarios[nombre];
  if (!escenario) throw new Error(`Escenario desconocido: ${nombre}`);
  const cwd = mkdtempSync(join(tmpdir(), 'kanri-grabar-'));
  try {
    await escenario(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
