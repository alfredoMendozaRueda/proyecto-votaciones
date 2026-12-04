/**
 * ProcesoClaude contra el motor simulado, que reproduce transcripciones
 * reales del CLI. Comprueba el ida y vuelta completo sin gastar tokens.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ProcesoClaude } from '../../src/motor-ia/proceso.ts';
import type { OpcionesSesion } from '../../src/motor-ia/argumentos.ts';
import type { EstadoVisible } from '../../src/motor-ia/sesion.ts';

const SIMULADO = fileURLToPath(new URL('../../herramientas/claude-simulado.ts', import.meta.url));
const transcripcion = (n: string) => fileURLToPath(new URL(`../transcripciones/${n}.jsonl`, import.meta.url));

function lanzar(nombre: string, respuesta: 'permitir' | 'denegar' | 'equivocada', opciones: OpcionesSesion = {}) {
  const proceso = new ProcesoClaude({
    cwd: tmpdir(),
    ejecutable: process.execPath,
    argumentosPrevios: [SIMULADO, transcripcion(nombre)],
    opciones,
  });
  const estados: EstadoVisible[] = [];
  proceso.alSuceso((s, e) => {
    if (estados.at(-1) !== e.estado) estados.push(e.estado);
    if (s.tipo === 'permiso') {
      setImmediate(() => {
        if (respuesta === 'permitir') proceso.permitir(s.peticionId);
        else if (respuesta === 'denegar') proceso.denegar(s.peticionId);
        else proceso.denegar(s.peticionId); // en la transcripción se permitió
      });
    }
    if (s.tipo === 'fin') void proceso.cerrar();
  });
  proceso.iniciar();
  return { proceso, estados };
}

describe('ProcesoClaude con el motor simulado', () => {
  it('conversación simple: termina sin leer y con la respuesta', async () => {
    const { proceso, estados } = lanzar('texto', 'permitir');
    proceso.enviar('Responde solo con la palabra: hola');
    assert.equal(await proceso.terminado(), 0);
    assert.deepEqual(estados, ['working', 'unread']);
    assert.match(proceso.estado.ultimoTexto ?? '', /hola/i);
    assert.ok(proceso.estado.costeUsd > 0);
  });

  it('permiso permitido: pasa por «espera tu permiso» y sigue', async () => {
    const { proceso, estados } = lanzar('permiso-permitido', 'permitir');
    proceso.enviar('Ejecuta echo');
    assert.equal(await proceso.terminado(), 0, proceso.errores);
    assert.deepEqual(estados, ['working', 'needs_input', 'working', 'unread']);
    assert.equal(proceso.estado.ultimoTexto, 'hecho');
  });

  it('permiso denegado: Claude sigue y responde sin ejecutar', async () => {
    const { proceso, estados } = lanzar('permiso-denegado', 'denegar');
    proceso.enviar('Ejecuta echo');
    assert.equal(await proceso.terminado(), 0, proceso.errores);
    assert.deepEqual(estados, ['working', 'needs_input', 'working', 'unread']);
  });

  it('si Kanri contesta otra cosa de lo esperado, el motor lo detecta', async () => {
    const { proceso } = lanzar('permiso-permitido', 'equivocada');
    proceso.enviar('Ejecuta echo');
    assert.equal(await proceso.terminado(), 2);
    assert.match(proceso.errores, /se esperaba allow y llegó deny/);
    assert.equal(proceso.estado.estado, 'failed');
  });

  it('reanudar: parte de dormida y conserva el id', async () => {
    const lineas = readFileSync(transcripcion('reanudar'), 'utf8').split('\n').filter(Boolean);
    const init = lineas.map((l) => JSON.parse(l) as { e: Record<string, unknown> }).find((l) => l.e['subtype'] === 'init');
    const id = String(init?.e['session_id']);
    const { proceso, estados } = lanzar('reanudar', 'permitir', { reanudar: id });
    assert.equal(proceso.estado.estado, 'sleeping');
    proceso.enviar('¿Cuál era la palabra clave?');
    assert.equal(await proceso.terminado(), 0, proceso.errores);
    assert.equal(proceso.estado.sesionId, id);
    assert.match(proceso.estado.ultimoTexto ?? '', /grulla/i);
    assert.deepEqual(estados, ['working', 'unread']);
  });

  it('no deja responder a un permiso que no existe', () => {
    const proceso = new ProcesoClaude({ cwd: tmpdir() });
    assert.throws(() => proceso.permitir('nada'), /No hay ningún permiso pendiente/);
  });
});
