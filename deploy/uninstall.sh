#!/usr/bin/env bash
# AstraPBX : désinstallation propre. Par défaut une sauvegarde est faite et les données sont conservées.
#   sudo /opt/astrapbx/src/deploy/uninstall.sh [--purge] [--no-backup] [--yes] [--dir /opt/astrapbx]
set -Eeuo pipefail
DIR="/opt/astrapbx"; PURGE=0; BACKUP=1; YES=0
while [[ $# -gt 0 ]]; do case "$1" in
  --purge) PURGE=1; shift ;; --no-backup) BACKUP=0; shift ;; --yes|-y) YES=1; shift ;; --dir) DIR="$2"; shift 2 ;;
  -h|--help) sed -n 2,3p "$0"; exit 0 ;; *) echo "Option inconnue : $1" >&2; exit 2 ;; esac; done
[[ $EUID -eq 0 ]] || { echo "Relancez avec sudo." >&2; exit 1; }
[[ -f "$DIR/.env" ]] || { echo "Aucune installation AstraPBX dans $DIR." >&2; exit 1; }
STATE="$DIR/.install-state"; [[ -f "$STATE" ]] && . "$STATE"
MODE="$(sed -n 's/^DEPLOY_MODE=//p' "$DIR/.env")"; MODE="${MODE:-docker}"
say() { printf '%s\n' "$*"; }
say "Désinstallation d'AstraPBX ($DIR, mode $MODE)$([[ $PURGE -eq 1 ]] && echo ' avec suppression des données')"
if [[ $YES -eq 0 ]]; then read -r -p "Confirmer ? (o/n) " r </dev/tty; [[ "$r" =~ ^[oOyY] ]] || { say "Annulé."; exit 0; }; fi
CLI="$DIR/src/deploy/bin/astrapbx"
OUT="${SUDO_HOME:-/root}"; ARCHIVE=""

if [[ $MODE == native ]]; then
  # shellcheck disable=SC1091
  set -a; . "$DIR/.env"; set +a
  if [[ $BACKUP -eq 1 ]] && "$PG_BINDIR/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT" 2>/dev/null; then
    ARCHIVE="$OUT/astrapbx-avant-desinstallation-$(date +%Y%m%d-%H%M).tar.gz"
    "$CLI" backup "$ARCHIVE" >/dev/null && say "Sauvegarde : $ARCHIVE"
  fi
  say "Arrêt et suppression des services AstraPBX"
  UNITS=(astrapbx-api.service astrapbx-asterisk.service astrapbx-postgres.service astrapbx.target)
  if [[ -d /run/systemd/system ]]; then
    systemctl disable --now "${UNITS[@]}" 2>/dev/null || true
    for u in "${UNITS[@]}"; do rm -f "/etc/systemd/system/$u"; done
    systemctl daemon-reload
  fi
  "$DIR/src/deploy/native/run.sh" stop >/dev/null 2>&1 || true
  pkill -u "${ASTRAPBX_USER:-astrapbx}" 2>/dev/null || true
else
  COMPOSE=(docker compose --env-file "$DIR/.env" -f "$DIR/src/deploy/docker-compose.yml" -p astrapbx)
  if [[ $BACKUP -eq 1 ]] && docker ps --format '{{.Names}}' | grep -qx astrapbx-postgres; then
    ARCHIVE="$OUT/astrapbx-avant-desinstallation-$(date +%Y%m%d-%H%M).tar.gz"
    "$CLI" backup "$ARCHIVE" >/dev/null && say "Sauvegarde : $ARCHIVE"
  fi
  say "Arrêt et suppression des conteneurs et du réseau astrapbx"
  "${COMPOSE[@]}" down --remove-orphans || true
  [[ $PURGE -eq 1 ]] && docker image rm astrapbx/asterisk:"$(grep ^ASTRAPBX_VERSION= "$DIR/.env" | cut -d= -f2)" astrapbx/console:"$(grep ^ASTRAPBX_VERSION= "$DIR/.env" | cut -d= -f2)" 2>/dev/null || true
fi

if [[ -f /etc/systemd/system/astrapbx-firewall.service || -x /usr/local/sbin/astrapbx-firewall ]]; then
  say "Suppression de la chaîne de pare-feu ASTRAPBX"
  systemctl disable --now astrapbx-firewall.service 2>/dev/null || true
  ASTRAPBX_DIR="$DIR" /usr/local/sbin/astrapbx-firewall teardown 2>/dev/null || true
  rm -f /etc/systemd/system/astrapbx-firewall.service /usr/local/sbin/astrapbx-firewall; systemctl daemon-reload 2>/dev/null || true
fi
[[ -L /usr/local/bin/astrapbx ]] && rm -f /usr/local/bin/astrapbx
if [[ "${STOPPED_EXISTING_ASTERISK:-0}" == 1 ]]; then
  say "Réactivation de l'Asterisk qui existait avant AstraPBX"
  [[ "${ASTERISK_WAS_ENABLED:-0}" == 1 ]] && systemctl enable asterisk 2>/dev/null || true
  systemctl start asterisk 2>/dev/null || say "  (démarrage impossible : vérifiez « systemctl status asterisk »)"
fi
if [[ $MODE == native ]]; then
  for l in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*; do
    [[ -L "$l" && "$(readlink -f "$l")" == "$DIR/nginx/astrapbx.conf" ]] && say "nginx n'est pas modifié : retirez vous-même le lien $l, puis « nginx -t && systemctl reload nginx »."
  done
fi
if [[ $PURGE -eq 1 ]]; then
  rm -rf "$DIR"; say "Dossier $DIR supprimé."
  if [[ -n "${CREATED_USER:-}" ]] && id "$CREATED_USER" >/dev/null 2>&1; then userdel "$CREATED_USER" 2>/dev/null && say "Utilisateur système $CREATED_USER supprimé."; fi
else say "Données conservées dans $DIR (supprimez-le à la main, ou relancez avec --purge)."; fi
[[ "${INSTALLED_DOCKER:-0}" == 1 ]] && say "Docker avait été installé par AstraPBX ; il n'est pas retiré (d'autres services peuvent en dépendre)."
[[ "${INSTALLED_POSTGRESQL_PKG:-0}" == 1 ]] && say "Le paquet postgresql avait été installé par AstraPBX ; il n'est pas retiré (aucun cluster système n'a été créé)."
say "Désinstallation terminée.${ARCHIVE:+ Sauvegarde : $ARCHIVE}"
