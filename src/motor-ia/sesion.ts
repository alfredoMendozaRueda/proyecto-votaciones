/**
 * Máquina de estados de una sesión de IA tal como la ve la interfaz
 * (pestañas, centro de mando, notificaciones). Es pura: recibe el estado y
 * un suceso y devuelve el estado nuevo, así se prueba sin procesos.
 */
import type { EventoMotor, UsoHerramienta } from './eventos.ts';

/** Estados de interfaz.estados_de_sesion en la spec. */
export type EstadoVisible = 'working' | 'needs_input' | 'idle' | 'unread' | 'failed' | 'sleeping';

export interface PermisoPendiente {
  readonly peticionId: string;
  readonly herramienta: string;
  readonly entrada: Readonly<Record<string, unknown>>;
  readonly descripcion: string | null;
}

export interface EstadoSesion {
  readonly estado: EstadoVisible;
  readonly sesionId: string | null;
  readonly modelo: string | null;
  readonly permisosPendientes: readonly PermisoPendiente[];
  readonly herramientasEnCurso: readonly UsoHerramienta[];
  /** Texto que va llegando del turno actual (se vacía al llegar el mensaje completo). */
  readonly textoEnCurso: string;
  readonly ultimoTexto: string | null;
  readonly ultimoResumen: string | null;
  readonly costeUsd: number;
  readonly error: string | null;
}

/** Sucesos que no vienen del CLI sino de Kanri o del proceso. */
export type AccionSesion =
  | { readonly tipo: 'enviado' }
  | { readonly tipo: 'permiso_respondido'; readonly peticionId: string }
  | { readonly tipo: 'leida' }
  | { readonly tipo: 'dormir' }
  | { readonly tipo: 'proceso_terminado'; readonly codigo: number | null };

export type Suceso = EventoMotor | AccionSesion;

export function estadoInicial(sesionId: string | null = null): EstadoSesion {
  return {
    estado: sesionId ? 'sleeping' : 'idle',
    sesionId,
    modelo: null,
    permisosPendientes: [],
    herramientasEnCurso: [],
    textoEnCurso: '',
    ultimoTexto: null,
    ultimoResumen: null,
    costeUsd: 0,
    error: null,
  };
}

function ocupado(e: EstadoSesion): EstadoVisible {
  return e.permisosPendientes.length > 0 ? 'needs_input' : 'working';
}

export function reducir(e: EstadoSesion, s: Suceso): EstadoSesion {
  switch (s.tipo) {
    case 'inicio':
      return { ...e, sesionId: s.sesionId || e.sesionId, modelo: s.modelo || e.modelo, error: null, estado: ocupado(e) };
    case 'enviado':
    case 'pensando':
      return { ...e, error: null, estado: ocupado(e) };
    case 'texto':
      return s.subagente ? e : { ...e, textoEnCurso: e.textoEnCurso + s.delta, estado: ocupado(e) };
    case 'mensaje': {
      const enCurso = [...e.herramientasEnCurso, ...s.herramientas];
      if (s.subagente) return { ...e, herramientasEnCurso: enCurso };
      return {
        ...e,
        herramientasEnCurso: enCurso,
        textoEnCurso: '',
        ultimoTexto: s.texto || e.ultimoTexto,
        estado: ocupado(e),
      };
    }
    case 'resultado_herramienta':
      return { ...e, herramientasEnCurso: e.herramientasEnCurso.filter((h) => h.id !== s.usoId) };
    case 'permiso': {
      if (e.permisosPendientes.some((p) => p.peticionId === s.peticionId)) return e;
      const permisosPendientes = [
        ...e.permisosPendientes,
        { peticionId: s.peticionId, herramienta: s.herramienta, entrada: s.entrada, descripcion: s.descripcion },
      ];
      return { ...e, permisosPendientes, estado: 'needs_input' };
    }
    case 'permiso_respondido': {
      const siguiente = { ...e, permisosPendientes: e.permisosPendientes.filter((p) => p.peticionId !== s.peticionId) };
      return { ...siguiente, estado: ocupado(siguiente) };
    }
    case 'resumen':
      return { ...e, ultimoResumen: s.texto };
    case 'fin':
      return {
        ...e,
        sesionId: s.sesionId || e.sesionId,
        estado: s.ok ? 'unread' : 'failed',
        permisosPendientes: [],
        herramientasEnCurso: [],
        textoEnCurso: '',
        ultimoTexto: s.texto ?? e.ultimoTexto,
        costeUsd: e.costeUsd + (s.costeUsd ?? 0),
        error: s.ok ? null : (s.texto ?? 'La sesión terminó con un error'),
      };
    case 'leida':
      return e.estado === 'unread' ? { ...e, estado: 'idle' } : e;
    case 'dormir':
      return { ...e, estado: 'sleeping', permisosPendientes: [], herramientasEnCurso: [], textoEnCurso: '' };
    case 'proceso_terminado':
      if (e.estado === 'working' || e.estado === 'needs_input') {
        return {
          ...e,
          estado: 'failed',
          permisosPendientes: [],
          herramientasEnCurso: [],
          error: `El proceso de Claude se cerró a mitad de turno (código ${s.codigo ?? 'desconocido'})`,
        };
      }
      return e;
    case 'respuesta_control':
    case 'ignorado':
      return e;
  }
}
