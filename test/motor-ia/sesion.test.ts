import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estadoInicial, reducir, type EstadoSesion, type Suceso } from '../../src/motor-ia/sesion.ts';

function aplicar(sucesos: Suceso[], inicial: EstadoSesion = estadoInicial()): EstadoSesion {
  return sucesos.reduce(reducir, inicial);
}

const permiso = (id: string): Suceso => ({
  tipo: 'permiso',
  peticionId: id,
  herramienta: 'Bash',
  entrada: { command: 'npx webpack' },
  descripcion: null,
  ruta: null,
});

const fin = (ok: boolean, coste = 0.01): Suceso => ({
  tipo: 'fin',
  ok,
  sesionId: 's1',
  texto: ok ? 'hecho' : 'falló',
  costeUsd: coste,
  duracionMs: 10,
  turnos: 1,
  permisosDenegados: 0,
});

describe('máquina de estados de la sesión', () => {
  it('una sesión nueva está en reposo y una reanudable, dormida', () => {
    assert.equal(estadoInicial().estado, 'idle');
    assert.equal(estadoInicial('abc').estado, 'sleeping');
  });

  it('trabajando → espera permiso → trabajando → terminada sin leer → en reposo', () => {
    const pasos: Suceso[] = [{ tipo: 'enviado' }, permiso('p1'), { tipo: 'permiso_respondido', peticionId: 'p1' }, fin(true), { tipo: 'leida' }];
    const estados = pasos.map((_, i) => aplicar(pasos.slice(0, i + 1)).estado);
    assert.deepEqual(estados, ['working', 'needs_input', 'working', 'unread', 'idle']);
  });

  it('con dos permisos pendientes sigue esperando hasta responder los dos', () => {
    const e = aplicar([{ tipo: 'enviado' }, permiso('p1'), permiso('p2'), { tipo: 'permiso_respondido', peticionId: 'p1' }]);
    assert.equal(e.estado, 'needs_input');
    assert.deepEqual(e.permisosPendientes.map((p) => p.peticionId), ['p2']);
    assert.equal(reducir(e, { tipo: 'permiso_respondido', peticionId: 'p2' }).estado, 'working');
  });

  it('el texto que llega por streaming no espera a que acabe el mensaje', () => {
    const e = aplicar([{ tipo: 'texto', delta: 'Hola, ', subagente: null }, { tipo: 'texto', delta: 'reviso', subagente: null }]);
    assert.equal(e.textoEnCurso, 'Hola, reviso');
    const completo = reducir(e, { tipo: 'mensaje', texto: 'Hola, reviso', herramientas: [], subagente: null });
    assert.equal(completo.textoEnCurso, '');
    assert.equal(completo.ultimoTexto, 'Hola, reviso');
  });

  it('el texto de un subagente no se mezcla con el de la sesión', () => {
    const e = aplicar([{ tipo: 'texto', delta: 'del subagente', subagente: 'toolu_x' }]);
    assert.equal(e.textoEnCurso, '');
  });

  it('sigue las herramientas en curso hasta su resultado', () => {
    const e = aplicar([
      { tipo: 'mensaje', texto: '', herramientas: [{ id: 't1', nombre: 'Read', entrada: {} }, { id: 't2', nombre: 'Grep', entrada: {} }], subagente: null },
      { tipo: 'resultado_herramienta', usoId: 't1', error: false, contenido: '', subagente: null },
    ]);
    assert.deepEqual(e.herramientasEnCurso.map((h) => h.id), ['t2']);
  });

  it('acumula el coste de los turnos y marca el error', () => {
    const e = aplicar([fin(true, 0.01), { tipo: 'enviado' }, fin(false, 0.02)]);
    assert.equal(e.estado, 'failed');
    assert.equal(e.error, 'falló');
    assert.ok(Math.abs(e.costeUsd - 0.03) < 1e-9);
  });

  it('si el proceso muere a mitad de turno la sesión falla; si estaba quieta, no', () => {
    const muerto = aplicar([{ tipo: 'enviado' }, permiso('p1'), { tipo: 'proceso_terminado', codigo: 137 }]);
    assert.equal(muerto.estado, 'failed');
    assert.match(muerto.error ?? '', /137/);
    assert.deepEqual(muerto.permisosPendientes, []);
    assert.equal(aplicar([fin(true), { tipo: 'proceso_terminado', codigo: 0 }]).estado, 'unread');
  });

  it('dormir libera lo pendiente y no cuenta como fallo al morir el proceso', () => {
    const e = aplicar([{ tipo: 'enviado' }, permiso('p1'), { tipo: 'dormir' }, { tipo: 'proceso_terminado', codigo: null }]);
    assert.equal(e.estado, 'sleeping');
    assert.deepEqual(e.permisosPendientes, []);
  });
});
