/**
 * Un proceso `claude` vivo por sesión activa. Escribe mensajes por stdin,
 * lee eventos por stdout y mantiene el estado de la sesión al día.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { argumentosSesion, type OpcionesSesion } from './argumentos.ts';
import { interpretarLinea, type EventoMotor } from './eventos.ts';
import { denegar, mensajeUsuario, peticionControl, permitir, serializar, type MensajeSaliente } from './mensajes.ts';
import { estadoInicial, reducir, type EstadoSesion, type Suceso } from './sesion.ts';

export interface ConfigProceso {
  readonly cwd: string;
  readonly opciones?: OpcionesSesion;
  /** Ejecutable de Claude; por defecto `claude` del PATH. */
  readonly ejecutable?: string;
  /** Argumentos delante de los de la sesión (p. ej. el script del motor simulado). */
  readonly argumentosPrevios?: readonly string[];
  readonly entorno?: NodeJS.ProcessEnv;
  /** Se llama con cada mensaje que entra o sale (para grabar transcripciones). */
  readonly alTrafico?: (direccion: 'entra' | 'sale', linea: string) => void;
}

type Oyente = (evento: Suceso, estado: EstadoSesion) => void;

export class ProcesoClaude {
  #config: ConfigProceso;
  #hijo: ChildProcessWithoutNullStreams | null = null;
  #estado: EstadoSesion;
  #oyentes = new Set<Oyente>();
  #errores = '';
  #terminado: Promise<number | null> | null = null;

  constructor(config: ConfigProceso) {
    this.#config = config;
    this.#estado = estadoInicial(config.opciones?.reanudar ?? null);
  }

  get estado(): EstadoSesion {
    return this.#estado;
  }

  /** Salida de error del proceso (últimos 4 KB), para diagnosticar. */
  get errores(): string {
    return this.#errores;
  }

  alSuceso(oyente: Oyente): () => void {
    this.#oyentes.add(oyente);
    return () => this.#oyentes.delete(oyente);
  }

  iniciar(): void {
    if (this.#hijo) throw new Error('El proceso ya está iniciado');
    const args = [...(this.#config.argumentosPrevios ?? []), ...argumentosSesion(this.#config.opciones)];
    const hijo = spawn(this.#config.ejecutable ?? 'claude', args, {
      cwd: this.#config.cwd,
      env: this.#config.entorno ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#hijo = hijo;
    hijo.stderr.setEncoding('utf8');
    hijo.stderr.on('data', (trozo: string) => {
      this.#errores = (this.#errores + trozo).slice(-4096);
    });
    hijo.stdin.on('error', () => {
      // El proceso puede cerrarse mientras escribimos; lo notifica 'exit'.
    });
    createInterface({ input: hijo.stdout }).on('line', (linea) => {
      this.#config.alTrafico?.('sale', linea);
      for (const evento of interpretarLinea(linea)) this.#emitir(evento);
    });
    this.#terminado = new Promise((resolver) => {
      hijo.on('error', (error) => {
        this.#errores += String(error);
        this.#emitir({ tipo: 'proceso_terminado', codigo: null });
        resolver(null);
      });
      hijo.on('exit', (codigo) => {
        this.#emitir({ tipo: 'proceso_terminado', codigo });
        resolver(codigo);
      });
    });
    this.#escribir(peticionControl(`kanri-init-${randomUUID()}`, 'initialize'));
  }

  enviar(texto: string): void {
    this.#escribir(mensajeUsuario(texto));
    this.#emitir({ tipo: 'enviado' });
  }

  permitir(peticionId: string, entradaModificada?: Readonly<Record<string, unknown>>): void {
    const pendiente = this.#pendiente(peticionId);
    this.#escribir(permitir(peticionId, entradaModificada ?? pendiente.entrada));
    this.#emitir({ tipo: 'permiso_respondido', peticionId });
  }

  denegar(peticionId: string, motivo = 'El usuario lo ha denegado desde Kanri'): void {
    this.#pendiente(peticionId);
    this.#escribir(denegar(peticionId, motivo));
    this.#emitir({ tipo: 'permiso_respondido', peticionId });
  }

  interrumpir(): void {
    this.#escribir(peticionControl(`kanri-int-${randomUUID()}`, 'interrupt'));
  }

  /** Espera a que el proceso termine sin cerrarlo. */
  async terminado(): Promise<number | null> {
    return this.#terminado ?? null;
  }

  /**
   * Cierra la entrada: el CLI termina cuando acaba el turno en curso.
   * Ojo: con la entrada cerrada el CLI ya no puede pedir permisos (fallan con
   * «Stream closed»), así que solo se cierra después del evento `fin`.
   */
  async cerrar(): Promise<number | null> {
    this.#hijo?.stdin.end();
    return this.#terminado ?? null;
  }

  /** Duerme la sesión: mata el proceso y libera su memoria. Se reanuda con su id. */
  async dormir(): Promise<void> {
    this.#emitir({ tipo: 'dormir' });
    if (this.#hijo && this.#hijo.exitCode === null) this.#hijo.kill();
    await this.#terminado;
  }

  #pendiente(peticionId: string) {
    const p = this.#estado.permisosPendientes.find((x) => x.peticionId === peticionId);
    if (!p) throw new Error(`No hay ningún permiso pendiente con id ${peticionId}`);
    return p;
  }

  #escribir(m: MensajeSaliente): void {
    if (!this.#hijo) throw new Error('El proceso no está iniciado');
    const linea = serializar(m);
    this.#config.alTrafico?.('entra', linea.trimEnd());
    this.#hijo.stdin.write(linea);
  }

  #emitir(s: EventoMotor | Suceso): void {
    this.#estado = reducir(this.#estado, s);
    for (const oyente of this.#oyentes) oyente(s, this.#estado);
  }
}
