// Prueba de concepto de la fase 0: RAM de Electron + Monaco.
//
//   npm run medir                 (en Windows)
//   xvfb-run -a npm run medir     (en Linux sin pantalla)
//
// Mide tres escenarios y escribe resultados.json:
//   vacia      ventana con la interfaz vacía
//   monaco     Monaco con un archivo PHP de 2.000 líneas
//   completo   Monaco con 8 archivos abiertos y un editor de diff
import { app, BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const ESCENARIOS = ['vacia', 'monaco', 'completo'];
const ESPERA_MS = 4000;

function mb(kb) {
  return Math.round(kb / 1024);
}

// En Linux el RSS cuenta varias veces las bibliotecas compartidas entre
// procesos. PSS reparte lo compartido; USS es solo lo propio (lo más
// parecido a «bytes privados» de Windows).
function memoriaLinux(pid) {
  if (process.platform !== 'linux') return {};
  try {
    const texto = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const kb = (campo) => Number(new RegExp(`^${campo}:\\s+(\\d+)`, 'm').exec(texto)?.[1] ?? 0);
    return { pssMb: mb(kb('Pss')), ussMb: mb(kb('Private_Clean') + kb('Private_Dirty')) };
  } catch {
    return {};
  }
}

async function medir(escenario) {
  const ventana = new BrowserWindow({
    width: 1440,
    height: 900,
    show: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  await ventana.loadFile(join(aqui, 'index.html'), { query: { escenario } });
  await ventana.webContents.executeJavaScript('window.listo');
  await new Promise((r) => setTimeout(r, ESPERA_MS));
  const procesos = app.getAppMetrics().map((p) => ({
    tipo: p.type,
    nombre: p.name ?? p.serviceName ?? '',
    mb: mb(p.memory.workingSetSize),
    privadoMb: p.memory.privateBytes ? mb(p.memory.privateBytes) : null,
    ...memoriaLinux(p.pid),
  }));
  const heapRenderer = await ventana.webContents.executeJavaScript(
    'performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null',
  );
  ventana.destroy();
  await new Promise((r) => setTimeout(r, 1500));
  return {
    escenario,
    totalMb: procesos.reduce((s, p) => s + p.mb, 0),
    totalPssMb: procesos.reduce((s, p) => s + (p.pssMb ?? 0), 0) || null,
    totalUssMb: procesos.reduce((s, p) => s + (p.ussMb ?? 0), 0) || null,
    heapJsRendererMb: heapRenderer,
    procesos,
  };
}

app.whenReady().then(async () => {
  const resultados = [];
  for (const e of ESCENARIOS) resultados.push(await medir(e));
  const salida = {
    fecha: new Date().toISOString(),
    plataforma: `${process.platform}-${process.arch}`,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    nota: 'workingSetSize por proceso (RSS en Linux). En Windows mirar también privadoMb.',
    resultados,
  };
  writeFileSync(join(aqui, 'resultados.json'), JSON.stringify(salida, null, 2) + '\n');
  for (const r of resultados) console.log(`${r.escenario.padEnd(9)} RSS ${r.totalMb} MB · PSS ${r.totalPssMb ?? "-"} MB · USS ${r.totalUssMb ?? "-"} MB (${r.procesos.length} procesos)`);
  app.quit();
});

app.on('window-all-closed', () => {});
