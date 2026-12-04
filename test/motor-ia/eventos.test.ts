import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { interpretarLinea, type EventoMotor } from '../../src/motor-ia/eventos.ts';

/** Eventos que produce una transcripción real grabada del CLI. */
function eventosDe(nombre: string): EventoMotor[] {
  const ruta = new URL(`../transcripciones/${nombre}.jsonl`, import.meta.url);
  return readFileSync(ruta, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { k: string; e: unknown })
    .filter((l) => l.k === 'sale')
    .flatMap((l) => interpretarLinea(JSON.stringify(l.e)));
}

function primero<T extends EventoMotor['tipo']>(eventos: EventoMotor[], tipo: T) {
  const e = eventos.find((x) => x.tipo === tipo);
  assert.ok(e, `falta un evento ${tipo}`);
  return e as Extract<EventoMotor, { tipo: T }>;
}

describe('interpretarLinea con transcripciones reales', () => {
  it('texto: inicio, texto en streaming y fin con coste', () => {
    const ev = eventosDe('texto');
    const inicio = primero(ev, 'inicio');
    assert.match(inicio.sesionId, /^[0-9a-f-]{36}$/);
    assert.equal(inicio.cwd, '/proyecto');
    assert.ok(inicio.version, 'el init trae la versión del CLI');
    const streaming = ev.filter((e) => e.tipo === 'texto').map((e) => (e.tipo === 'texto' ? e.delta : '')).join('');
    assert.match(streaming, /hola/i);
    const fin = primero(ev, 'fin');
    assert.equal(fin.ok, true);
    assert.equal(fin.sesionId, inicio.sesionId);
    assert.match(fin.texto ?? '', /hola/i);
    assert.ok((fin.costeUsd ?? 0) > 0);
  });

  it('permiso: la petición trae herramienta, comando e id para responder', () => {
    const ev = eventosDe('permiso-permitido');
    const permiso = primero(ev, 'permiso');
    assert.equal(permiso.herramienta, 'Bash');
    assert.match(String(permiso.entrada['command']), /echo kanri > prueba\.txt/);
    assert.ok(permiso.peticionId.length > 0);
    const mensaje = ev.find((e) => e.tipo === 'mensaje' && e.herramientas.length > 0);
    assert.ok(mensaje && mensaje.tipo === 'mensaje');
    const resultado = primero(ev, 'resultado_herramienta');
    assert.equal(resultado.usoId, mensaje.herramientas[0]?.id);
    assert.equal(resultado.error, false);
    assert.equal(primero(ev, 'fin').permisosDenegados, 0);
  });

  it('permiso denegado: el resultado de la herramienta es un error y el fin lo cuenta', () => {
    const ev = eventosDe('permiso-denegado');
    assert.equal(primero(ev, 'resultado_herramienta').error, true);
    const fin = primero(ev, 'fin');
    assert.ok(fin.permisosDenegados >= 1);
    assert.match(fin.texto ?? '', /no/i);
  });

  it('reanudar: la sesión mantiene su id y recuerda la conversación', () => {
    const ev = eventosDe('reanudar');
    const fin = primero(ev, 'fin');
    assert.equal(fin.sesionId, primero(ev, 'inicio').sesionId);
    assert.match(fin.texto ?? '', /grulla/i);
  });
});

describe('interpretarLinea con entradas raras', () => {
  it('no rompe con líneas vacías, no JSON o tipos nuevos del CLI', () => {
    assert.deepEqual(interpretarLinea('   '), []);
    assert.equal(interpretarLinea('esto no es json')[0]?.tipo, 'ignorado');
    assert.equal(interpretarLinea('[1,2]')[0]?.tipo, 'ignorado');
    assert.deepEqual(interpretarLinea('{"type":"evento_del_futuro"}'), [{ tipo: 'ignorado', original: 'evento_del_futuro' }]);
    assert.deepEqual(interpretarLinea('{"type":"system","subtype":"thinking_tokens"}'), [
      { tipo: 'ignorado', original: 'system:thinking_tokens' },
    ]);
  });

  it('marca los mensajes de subagentes', () => {
    const [e] = interpretarLinea(JSON.stringify({
      type: 'assistant',
      parent_tool_use_id: 'toolu_padre',
      message: { content: [{ type: 'text', text: 'leyendo tests' }] },
    }));
    assert.deepEqual(e, { tipo: 'mensaje', texto: 'leyendo tests', herramientas: [], subagente: 'toolu_padre' });
  });

  it('un mensaje de usuario puede traer varios resultados de herramientas', () => {
    const ev = interpretarLinea(JSON.stringify({
      type: 'user',
      message: { content: [
        { type: 'tool_result', tool_use_id: 'a', content: 'uno' },
        { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'dos' }], is_error: true },
      ] },
    }));
    assert.deepEqual(ev.map((e) => (e.tipo === 'resultado_herramienta' ? [e.usoId, e.contenido, e.error] : null)), [
      ['a', 'uno', false],
      ['b', 'dos', true],
    ]);
  });

  it('un resultado con error se marca como fallido', () => {
    const [e] = interpretarLinea('{"type":"result","subtype":"error_max_turns","is_error":true,"session_id":"x"}');
    assert.equal(e?.tipo === 'fin' && e.ok, false);
  });
});
