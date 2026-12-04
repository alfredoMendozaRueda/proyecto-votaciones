#!/usr/bin/env bash
# Plantilla de script de arranque para el entorno de nube de Claude.
#
# Se ejecuta como root al crear el contenedor de cada sesión, desde la
# carpeta que contiene los repositorios. Deja Docker en marcha y las
# dependencias instaladas para que la sesión funcione igual que en el PC.
#
# Comprobado en la fase 0 (2026-12-04):
#   - El contenedor trae docker y docker compose, pero el servicio no arranca solo.
#   - Docker Hub responde 429 a descargas anónimas; mirror.gcr.io funciona.
#
# Uso: bash nube-setup.sh [carpeta-del-proyecto ...]
# Sin argumentos prepara todas las carpetas con .git que haya aquí.
set -euo pipefail

registro() { printf '[kanri] %s\n' "$*"; }

arrancar_docker() {
  if ! command -v dockerd >/dev/null 2>&1; then
    registro "sin dockerd en esta imagen: me salto Docker"
    return 0
  fi
  mkdir -p /etc/docker
  if [ ! -s /etc/docker/daemon.json ]; then
    printf '{\n  "registry-mirrors": ["https://mirror.gcr.io"]\n}\n' > /etc/docker/daemon.json
  elif command -v jq >/dev/null 2>&1 && ! jq -e '."registry-mirrors" // [] | index("https://mirror.gcr.io")' /etc/docker/daemon.json >/dev/null; then
    tmp=$(mktemp)
    jq '."registry-mirrors" = ((."registry-mirrors" // []) + ["https://mirror.gcr.io"])' /etc/docker/daemon.json > "$tmp"
    mv "$tmp" /etc/docker/daemon.json
  fi
  if docker info >/dev/null 2>&1; then
    registro "Docker ya estaba en marcha"
    return 0
  fi
  setsid nohup dockerd > /var/log/dockerd.log 2>&1 < /dev/null &
  for _ in $(seq 1 30); do
    if docker info >/dev/null 2>&1; then
      registro "Docker en marcha (espejo mirror.gcr.io)"
      return 0
    fi
    sleep 1
  done
  registro "Docker no arrancó en 30 s; mira /var/log/dockerd.log"
  return 1
}

preparar_proyecto() {
  local dir=$1
  [ -d "$dir" ] || { registro "no existe $dir: me lo salto"; return 0; }
  registro "preparando $dir"
  if [ -f "$dir/composer.json" ] && command -v composer >/dev/null 2>&1; then
    (cd "$dir" && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-interaction --no-progress)
  fi
  if [ -f "$dir/package-lock.json" ]; then
    (cd "$dir" && npm ci --no-audit --no-fund)
  elif [ -f "$dir/package.json" ]; then
    (cd "$dir" && npm install --no-audit --no-fund)
  fi
  # Las imágenes se bajan aquí para que la sesión no espere; los contenedores
  # los levanta la sesión cuando los necesite (docker compose up -d).
  for compose in compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
    if [ -f "$dir/$compose" ] && docker info >/dev/null 2>&1; then
      (cd "$dir" && docker compose -f "$compose" pull --quiet --ignore-buildable) || registro "no se pudieron bajar todas las imágenes de $dir"
      break
    fi
  done
}

arrancar_docker || true

if [ "$#" -gt 0 ]; then
  for dir in "$@"; do preparar_proyecto "$dir"; done
else
  for git_dir in */.git; do
    [ -e "$git_dir" ] || continue
    preparar_proyecto "${git_dir%/.git}"
  done
fi
registro "listo"
