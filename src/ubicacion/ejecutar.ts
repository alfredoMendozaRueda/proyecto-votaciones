/**
 * Ejecuta un plan de traspaso paso a paso, sin shell (cada argumento va
 * tal cual al programa). Para en el primer error y dice dónde.
 * Los pasos interactivos no se ejecutan aquí: se devuelven para abrirlos
 * en la terminal integrada.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Paso, Plan } from './traspaso.ts';

const exec = promisify(execFile);

export interface ConfigEjecucion {
  readonly cwd: string;
  /** Rutas de los programas (por defecto los del PATH). */
  readonly programas?: Partial<Record<Paso['programa'], readonly string[]>>;
}

export interface ResultadoEjecucion {
  readonly ok: boolean;
  readonly hechos: readonly { readonly paso: Paso; readonly salida: string }[];
  readonly fallo: { readonly paso: Paso; readonly error: string } | null;
  /** Pasos interactivos pendientes de abrir en una terminal. */
  readonly enTerminal: readonly Paso[];
}

export async function ejecutarPlan(plan: Plan, config: ConfigEjecucion): Promise<ResultadoEjecucion> {
  const hechos: { paso: Paso; salida: string }[] = [];
  const enTerminal: Paso[] = [];
  for (const paso of plan.pasos) {
    if (paso.interactivo) {
      enTerminal.push(paso);
      continue;
    }
    const [programa, ...previos] = config.programas?.[paso.programa] ?? [paso.programa];
    try {
      const { stdout, stderr } = await exec(programa ?? paso.programa, [...previos, ...paso.args], {
        cwd: config.cwd,
        maxBuffer: 8 * 1024 * 1024,
      });
      hechos.push({ paso, salida: `${stdout}${stderr}`.trim() });
    } catch (e) {
      const error = e as { stderr?: string; message?: string };
      return { ok: false, hechos, fallo: { paso, error: (error.stderr || error.message || String(e)).trim() }, enTerminal };
    }
  }
  return { ok: true, hechos, fallo: null, enTerminal };
}
