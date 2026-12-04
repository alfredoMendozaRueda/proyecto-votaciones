/**
 * Motor simulado: hace de `claude` reproduciendo una transcripción grabada.
 * Sirve para probar Kanri (y más adelante su interfaz) sin gastar tokens.
 *
 *   node herramientas/claude-simulado.ts <transcripcion.jsonl> [argumentos del CLI ignorados]
 *
 * Emite las líneas `sale` en orden y, en cada línea `entra`, espera a que
 * Kanri escriba un mensaje del mismo tipo. Si Kanri manda otra cosa, termina
 * con código 2 y lo explica por stderr.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { LineaTranscripcion } from './transcripcion.ts';

const ruta = process.argv[2];
if (!ruta) {
  process.stderr.write('Falta la ruta de la transcripción\n');
  process.exit(64);
}

const lineas = readFileSync(ruta, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as LineaTranscripcion);

const recibidas: Record<string, unknown>[] = [];
let esperando: ((m: Record<string, unknown> | null) => void) | null = null;
let entradaCerrada = false;

createInterface({ input: process.stdin })
  .on('line', (linea) => {
    if (!linea.trim()) return;
    const mensaje = JSON.parse(linea) as Record<string, unknown>;
    if (esperando) {
      const resolver = esperando;
      esperando = null;
      resolver(mensaje);
    } else {
      recibidas.push(mensaje);
    }
  })
  .on('close', () => {
    entradaCerrada = true;
    esperando?.(null);
  });

function siguiente(): Promise<Record<string, unknown> | null> {
  const ya = recibidas.shift();
  if (ya) return Promise.resolve(ya);
  if (entradaCerrada) return Promise.resolve(null);
  return new Promise((resolver) => (esperando = resolver));
}

function fallar(motivo: string): never {
  process.stderr.write(`claude-simulado: ${motivo}\n`);
  process.exit(2);
}

/** Ids que Kanri genera (initialize, interrupt) y que la transcripción tiene con otro valor. */
const idsTraducidos = new Map<string, string>();

for (const linea of lineas) {
  if (linea.k === 'entra') {
    const llegada = await siguiente();
    if (!llegada) fallar(`se esperaba un mensaje ${String(linea.e['type'])} y la entrada se cerró`);
    if (llegada['type'] !== linea.e['type']) {
      fallar(`se esperaba ${String(linea.e['type'])} y llegó ${String(llegada['type'])}`);
    }
    if (llegada['type'] === 'control_request') {
      idsTraducidos.set(String(linea.e['request_id']), String(llegada['request_id']));
    }
    if (llegada['type'] === 'control_response') {
      const esperado = (linea.e['response'] as Record<string, unknown>)['request_id'];
      const recibido = (llegada['response'] as Record<string, unknown>)['request_id'];
      if (esperado !== recibido) fallar(`respuesta a ${String(recibido)} cuando se esperaba a ${String(esperado)}`);
      const decision = (r: Record<string, unknown>) =>
        ((r['response'] as Record<string, unknown>)['response'] as Record<string, unknown> | undefined)?.['behavior'];
      if (decision(linea.e) !== decision(llegada)) {
        fallar(`se esperaba ${String(decision(linea.e))} y llegó ${String(decision(llegada))}`);
      }
    }
    continue;
  }
  let salida = linea.e;
  if (salida['type'] === 'control_response') {
    const r = salida['response'] as Record<string, unknown>;
    const traducido = idsTraducidos.get(String(r['request_id']));
    if (traducido) salida = { ...salida, response: { ...r, request_id: traducido } };
  }
  process.stdout.write(`${JSON.stringify(salida)}\n`);
  // Ceder el turno para que los eventos lleguen en trozos, como en el CLI real.
  await new Promise((r) => setImmediate(r));
}

// Como el CLI: termina cuando Kanri cierra la entrada.
while ((await siguiente()) !== null) {
  // mensajes de más tras el final: se ignoran
}
process.exit(0);
