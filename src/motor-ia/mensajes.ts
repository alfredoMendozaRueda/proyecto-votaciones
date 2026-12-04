/** Mensajes que Kanri escribe en la entrada (stdin) del CLI, uno por línea. */

export interface MensajeUsuario {
  readonly type: 'user';
  readonly message: { readonly role: 'user'; readonly content: string };
}

export interface PeticionControl {
  readonly type: 'control_request';
  readonly request_id: string;
  readonly request: { readonly subtype: 'initialize' | 'interrupt' };
}

export interface RespuestaPermiso {
  readonly type: 'control_response';
  readonly response: {
    readonly subtype: 'success';
    readonly request_id: string;
    readonly response:
      | { readonly behavior: 'allow'; readonly updatedInput: Readonly<Record<string, unknown>> }
      | { readonly behavior: 'deny'; readonly message: string };
  };
}

export type MensajeSaliente = MensajeUsuario | PeticionControl | RespuestaPermiso;

export function mensajeUsuario(contenido: string): MensajeUsuario {
  if (!contenido.trim()) throw new Error('El mensaje está vacío');
  return { type: 'user', message: { role: 'user', content: contenido } };
}

export function peticionControl(id: string, subtipo: 'initialize' | 'interrupt'): PeticionControl {
  return { type: 'control_request', request_id: id, request: { subtype: subtipo } };
}

export function permitir(peticionId: string, entrada: Readonly<Record<string, unknown>>): RespuestaPermiso {
  return {
    type: 'control_response',
    response: { subtype: 'success', request_id: peticionId, response: { behavior: 'allow', updatedInput: entrada } },
  };
}

export function denegar(peticionId: string, motivo: string): RespuestaPermiso {
  return {
    type: 'control_response',
    response: { subtype: 'success', request_id: peticionId, response: { behavior: 'deny', message: motivo } },
  };
}

export function serializar(m: MensajeSaliente): string {
  return `${JSON.stringify(m)}\n`;
}
