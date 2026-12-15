#!/usr/bin/env bash
# AstraPBX, installation native : lance un service (appelé par les unités systemd, ou directement sans systemd).
#   run.sh postgres|asterisk|api            exécute le service au premier plan (systemd)
#   run.sh start|stop|status [service]      sans systemd : démarre/arrête en arrière-plan (fichiers pid dans $DIR/run)
set -euo pipefail
SELF="$(readlink -f "${BASH_SOURCE[0]}")"
DIR="${ASTRAPBX_DIR:-$(cd "$(dirname "$SELF")/../../.." && pwd)}"
[[ -r "$DIR/.env" ]] || { echo "Configuration illisible : $DIR/.env" >&2; exit 1; }
set -a; . "$DIR/.env"; set +a
SERVICES=(postgres asterisk api)
PG_BIN="${PG_BINDIR:?PG_BINDIR absent de .env}"
AST_BIN="${ASTERISK_BIN:?ASTERISK_BIN absent de .env}"
AST_CONF="$DIR/asterisk/etc/asterisk.conf"
[[ -n "${NODE_DIR:-}" ]] && export PATH="$NODE_DIR:$PATH"
export PATH="$PG_BIN:$PATH"

foreground() {
  case "$1" in
    postgres) exec "$PG_BIN/postgres" -D "$DIR/data/postgres" ;;
    asterisk) exec "$AST_BIN" -f -C "$AST_CONF" ;;
    api)
      set -a; . "$DIR/etc/api.env"; set +a
      cd "$DIR/app"
      # Attente de PostgreSQL puis migrations (sans effet si la base est à jour)
      for _ in $(seq 1 30); do "$PG_BIN/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT" && break; sleep 1; done
      ./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma
      exec node dist/server.js ;;
    *) echo "service inconnu : $1" >&2; exit 2 ;;
  esac
}

# ---------- Sans systemd : processus en arrière-plan sous l'utilisateur astrapbx ----------
pidfile() { printf '%s/run/%s.pid' "$DIR" "$1"; }
running() { local p; p="$(cat "$(pidfile "$1")" 2>/dev/null)" && [[ -n "$p" ]] && kill -0 "$p" 2>/dev/null; }
as_user() { if [[ $EUID -eq 0 ]]; then runuser -u "${ASTRAPBX_USER:-astrapbx}" -- "$@"; else "$@"; fi; }
start_one() {
  local s="$1"
  running "$s" && { echo "$s : déjà démarré"; return; }
  as_user bash -c 'nohup "$0" "$1" >>"$2" 2>&1 </dev/null & echo $! > "$3"' "$SELF" "$s" "$DIR/logs/$s.log" "$(pidfile "$s")"
  echo "$s : démarré"
}
stop_one() {
  local s="$1" p
  running "$s" || { echo "$s : arrêté"; return; }
  p="$(cat "$(pidfile "$s")")"
  if [[ $s == postgres ]]; then kill -INT "$p"; else kill -TERM "$p"; fi
  for _ in $(seq 1 30); do kill -0 "$p" 2>/dev/null || break; sleep 1; done
  kill -0 "$p" 2>/dev/null && kill -KILL "$p"
  rm -f "$(pidfile "$s")"; echo "$s : arrêté"
}
action="${1:-status}"; shift || true
case "$action" in
  postgres|asterisk|api) foreground "$action" ;;
  start) for s in "${@:-${SERVICES[@]}}"; do start_one "$s"; if [[ $s == postgres ]]; then sleep 3; fi; done ;;
  stop) list=("${@:-${SERVICES[@]}}"); for ((i=${#list[@]}-1; i>=0; i--)); do stop_one "${list[$i]}"; done ;;
  status) for s in "${@:-${SERVICES[@]}}"; do running "$s" && echo "$s : actif (pid $(cat "$(pidfile "$s")"))" || echo "$s : arrêté"; done ;;
  *) sed -n 2,4p "$SELF"; exit 2 ;;
esac
