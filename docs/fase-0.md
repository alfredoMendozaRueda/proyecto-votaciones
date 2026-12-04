# Fase 0 · Pruebas de concepto

Fecha: 2026-12-04 · Claude Code 2.1.336 · Node 22.23 · Electron 45.6.1 · Monaco 0.58.0

Objetivo de la fase (spec, `fases_y_estimacion`): confirmar que el motor de IA
y el presupuesto de memoria son viables antes de construir nada más, y (v0.3.0)
que una sesión puede vivir en el PC o en la nube de Claude.

Todo lo de abajo se ha probado en el entorno de nube de Claude (Linux). Lo que
solo se puede probar en tu Windows con WSL está al final, en **Pendiente en el PC**.

## 1. Motor de IA: el CLI de Claude por stream-json ✅

Kanri lanza `claude` así (ver `src/motor-ia/argumentos.ts`):

```
claude -p --input-format stream-json --output-format stream-json --verbose \
       --include-partial-messages --permission-prompts host \
       --permission-prompt-tool stdio --permission-mode default
```

| Qué | Resultado |
|---|---|
| Streaming de texto | Llega en `stream_event` → `content_block_delta` / `text_delta` |
| Mensajes y herramientas | `assistant` (un mensaje por bloque) y `user` con `tool_result` |
| Permisos sin terminal | El CLI manda `control_request` `can_use_tool`; Kanri contesta `control_response` con `allow` o `deny`. Probado con Bash: permitido se ejecuta, denegado no. |
| Reanudar | `--resume <id>` mantiene el id y recuerda la conversación |
| Fin de turno | `result` con texto, coste, duración y permisos denegados |
| Resúmenes | `system/task_summary` y `system/post_turn_summary` (útiles para las tarjetas) |

**Hallazgo importante:** si se cierra la entrada (stdin) antes de que acabe el
turno, las peticiones de permiso fallan con `AbortError: Stream closed` y Claude
sigue sin poder ejecutar nada. La entrada solo se cierra tras el evento `result`.

Las transcripciones reales están en `test/transcripciones/` (limpias: sin rutas
del equipo, sin la lista de skills, sin datos de uso de la cuenta). El motor
simulado (`herramientas/claude-simulado.ts`) las reproduce para probar sin gastar
tokens; si Kanri contesta otra cosa de lo grabado (p. ej. deniega donde se
permitió), el simulador lo detecta.

Para volver a grabarlas con otra versión del CLI: `npm run grabar`
(usa haiku y respuestas de una palabra; cuesta céntimos).

## 2. PC y nube ✅ (con dos puntos por verificar)

Flags comprobados en `claude --help`:

| Flag | Para qué |
|---|---|
| `--cloud [descripcion\|id\|url]` | Crear una sesión en la nube o unirse a una |
| `--teleport [sesion]` | Traer una sesión de la nube al equipo |
| `--remote-control [nombre]` | Sesión interactiva visible en la app de Claude |

Implementado en `src/ubicacion/` y probado con repos de git reales (un remoto
bare hace de GitHub):

- **PC → nube**: si estás en `main` crea `kanri/<titulo>`; commit WIP de lo que
  haya a medias (con confirmación); push; `claude --cloud "<resumen>"`.
- **Nube → PC**: fetch; si tienes cambios sin commit, o stash o worktree aparte
  (nunca los pisa); ponerse al día; `claude --teleport <id>` en la terminal.

No he lanzado `claude --cloud` de verdad porque crea una sesión en tu cuenta.

**Por verificar:**
- Si `--cloud` trabaja sobre la rama actual o sobre la principal. El resumen ya
  le dice la rama explícitamente, así que funciona en los dos casos.
- `--remote-control` es para sesiones interactivas: con `-p` (como lanza Kanri)
  no se activa. Para que una sesión del PC salga en el móvil habrá que lanzarla
  interactiva en la terminal integrada o buscar otra vía. Lo miro en la fase 4.

## 3. Entorno de nube con Docker ✅

`entorno/nube-setup.sh` arranca Docker con el espejo `mirror.gcr.io`, instala
dependencias (composer, npm) y baja las imágenes del `docker compose`.
Probado aquí: con el espejo, `php:8.3-cli-alpine` se baja por su nombre normal y
`docker compose run` funciona. Sin espejo, Docker Hub responde 429.

El contenedor de nube tiene 4 núcleos y 15 GB de RAM.

## 4. RAM de Electron + Monaco ✅ (indicativo, en Linux)

`poc/ram-electron` (`xvfb-run -a npm run medir`). Resultados en
`poc/ram-electron/resultados.json`:

| Escenario | RSS (suma) | PSS | USS |
|---|---|---|---|
| Ventana vacía | 476 MB | 259 MB | 170 MB |
| Monaco con 1 archivo PHP de 2.000 líneas | 589 MB | 351 MB | 246 MB |
| Monaco con 8 archivos + editor de diff | 619 MB | 375 MB | 263 MB |

- El RSS sumado cuenta varias veces las bibliotecas compartidas; **PSS** es el
  número justo. Con PSS, Electron + Monaco cabe en el objetivo de ~450 MB, pero
  deja unos 75 MB para el resto de la interfaz: hay que vigilarlo desde la fase 1.
- Monaco aquí se carga entero (todos los lenguajes y workers). Con Vite y solo
  los lenguajes abiertos, como dice la spec, debería bajar.
- El proceso de GPU (~100 MB PSS) usa render por software bajo Xvfb; en Windows
  con GPU real cambia. **Hay que repetir la medida en tu PC**.

## Pendiente en el PC (Windows + WSL)

1. `npm run medir` en `poc/ram-electron` desde Windows y pasarme `resultados.json`.
2. Ruta y versión del `claude` que trae la app de escritorio.
3. Desplegar `ided` en WSL (fase 1: aún no existe).
4. Probar una vez `claude --cloud` y `claude --teleport` en un repo tuyo.

## Cómo comprobar todo

```
npm install
npm run check      # tipos + 49 pruebas
```
