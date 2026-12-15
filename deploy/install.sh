#!/usr/bin/env bash
# =============================================================================
# AstraPBX : installation non destructive dans /opt/astrapbx, avec ou sans Docker
#
#   sudo ./deploy/install.sh --diagnostic                 # diagnostic seul, ne modifie rien
#   sudo ./deploy/install.sh                              # Docker (défaut), interactif
#   sudo ./deploy/install.sh --mode native                # sans Docker, derrière votre nginx
#   sudo ./deploy/install.sh --yes --public-host pbx.exemple.fr
#
# Principes : rien n'est écrit hors de --dir (sauf le lien /usr/local/bin/astrapbx,
# les unités systemd astrapbx-* et la chaîne de pare-feu ASTRAPBX, tous retirés
# par uninstall.sh). Les ports occupés sont détectés et remplacés, un Asterisk déjà
# présent n'est jamais arrêté sans --existing-asterisk=stop.
# Mode natif : nginx et MySQL/MariaDB ne sont jamais installés, configurés ni redémarrés ;
# un vhost nginx prêt à l'emploi est fourni dans $DIR/nginx/astrapbx.conf.
# =============================================================================
set -Eeuo pipefail

AP_VERSION="0.1.0"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="/opt/astrapbx"
DRY_RUN=0; YES=0; INSTALL_DOCKER=0; FIREWALL=1; OPEN_PORTS=0
EXISTING_ASTERISK="keep"; PUBLIC_HOST=""; CERT=""; KEY=""
HTTP_BIND="0.0.0.0"; HTTP_PORT=80; HTTPS_PORT=443; SIP_PORT=5060; SIP_TLS_PORT=5061; RTP_START=10000; RTP_END=20000
PG_PORT=5433; AMI_PORT=5038; ARI_PORT=8088; SUBNET="172.31.250.0/24"; ASTERISK_VERSION="24-current"
MODE="docker"; API_PORT=3000; AST_BIN=""; AST_TARBALL=""; AST_REBUILD=0; MODE_SET=0
SMTP_HOST=""; SMTP_PORT=587; SMTP_USER=""; SMTP_PASSWORD=""; SMTP_FROM=""
declare -A USER_SET=()

usage() {
  cat <<EOF
AstraPBX ${AP_VERSION} : installation non destructive

  --diagnostic, --dry-run   Diagnostic seul (aucune modification)
  --mode docker|native      docker (défaut) : conteneurs, nginx intégré ;
                            native : sans Docker, services systemd, vhost fourni pour votre nginx,
                            MySQL/MariaDB et nginx jamais modifiés
  --dir DIR                 Dossier d'installation (défaut ${DIR})
  --public-host NOM         Nom DNS public de la console (QR codes, AsterPhone)
  --http-port N --https-port N --http-bind IP
  --sip-port N --sip-tls-port N --rtp-start N --rtp-end N
  --pg-port N --ami-port N --ari-port N --subnet CIDR
  --existing-asterisk keep|stop   keep (défaut) : cohabite sur d'autres ports ; stop : arrête et désactive l'Asterisk existant (restauré par uninstall.sh)
  --install-docker          Installe Docker depuis les paquets de la distribution s'il manque
  --no-firewall             Ne crée pas la chaîne ASTRAPBX (bannissements SIP inactifs)
  --open-ports              Autorise aussi les ports d'AstraPBX dans la chaîne ASTRAPBX
  --cert FICHIER --key FICHIER    Certificat TLS existant (sinon auto-signé)
  --smtp-host H --smtp-port N --smtp-user U --smtp-password P --smtp-from ADRESSE
  --asterisk-version V      Version des sources Asterisk (défaut ${ASTERISK_VERSION})
  Mode natif uniquement :
  --api-port N              Port local de la console, derrière nginx (défaut 3000, sur 127.0.0.1)
  --asterisk-tarball F      Archive des sources Asterisk déjà téléchargée
  --asterisk-bin CHEMIN     Utilise un Asterisk déjà installé (≥ 22.2) comme moteur, avec sa propre configuration
  --rebuild-asterisk        Recompile Asterisk lors d'une mise à jour
  --yes                     Accepte les choix proposés sans poser de question
EOF
}

while [[ $# -gt 0 ]]; do
  a="$1"; v="${2:-}"
  case "$a" in
    --diagnostic|--dry-run) DRY_RUN=1; shift ;;
    --mode=*) MODE="${a#*=}"; MODE_SET=1; shift ;;
    --mode) MODE="$v"; MODE_SET=1; shift 2 ;;
    --native) MODE=native; MODE_SET=1; shift ;;
    --api-port) API_PORT="$v"; USER_SET[API_PORT]=1; shift 2 ;;
    --asterisk-bin) AST_BIN="$v"; shift 2 ;;
    --asterisk-tarball) AST_TARBALL="$v"; shift 2 ;;
    --rebuild-asterisk) AST_REBUILD=1; shift ;;
    --yes|-y) YES=1; shift ;;
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --no-firewall) FIREWALL=0; shift ;;
    --open-ports) OPEN_PORTS=1; shift ;;
    --existing-asterisk=*) EXISTING_ASTERISK="${a#*=}"; shift ;;
    --existing-asterisk) EXISTING_ASTERISK="$v"; shift 2 ;;
    --dir) DIR="$v"; shift 2 ;;
    --public-host) PUBLIC_HOST="$v"; shift 2 ;;
    --cert) CERT="$v"; shift 2 ;;
    --key) KEY="$v"; shift 2 ;;
    --http-bind) HTTP_BIND="$v"; shift 2 ;;
    --http-port) HTTP_PORT="$v"; USER_SET[HTTP_PORT]=1; shift 2 ;;
    --https-port) HTTPS_PORT="$v"; USER_SET[HTTPS_PORT]=1; shift 2 ;;
    --sip-port) SIP_PORT="$v"; USER_SET[SIP_PORT]=1; shift 2 ;;
    --sip-tls-port) SIP_TLS_PORT="$v"; USER_SET[SIP_TLS_PORT]=1; shift 2 ;;
    --rtp-start) RTP_START="$v"; shift 2 ;;
    --rtp-end) RTP_END="$v"; shift 2 ;;
    --pg-port) PG_PORT="$v"; USER_SET[PG_PORT]=1; shift 2 ;;
    --ami-port) AMI_PORT="$v"; USER_SET[AMI_PORT]=1; shift 2 ;;
    --ari-port) ARI_PORT="$v"; USER_SET[ARI_PORT]=1; shift 2 ;;
    --subnet) SUBNET="$v"; USER_SET[SUBNET]=1; shift 2 ;;
    --smtp-host) SMTP_HOST="$v"; shift 2 ;;
    --smtp-port) SMTP_PORT="$v"; shift 2 ;;
    --smtp-user) SMTP_USER="$v"; shift 2 ;;
    --smtp-password) SMTP_PASSWORD="$v"; shift 2 ;;
    --smtp-from) SMTP_FROM="$v"; shift 2 ;;
    --asterisk-version) ASTERISK_VERSION="$v"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Option inconnue : $a" >&2; usage; exit 2 ;;
  esac
done
[[ "$EXISTING_ASTERISK" =~ ^(keep|stop)$ ]] || { echo "--existing-asterisk : keep ou stop" >&2; exit 2; }
[[ "$MODE" =~ ^(docker|native)$ ]] || { echo "--mode : docker ou native" >&2; exit 2; }
# Mise à jour : le mode d'une installation existante est conservé, sauf choix explicite
if [[ -f "$DIR/.env" ]] && grep -q '^DEPLOY_MODE=native' "$DIR/.env" && [[ $MODE_SET -eq 0 ]]; then MODE=native; fi
[[ -n "$AST_BIN" && ! -x "$AST_BIN" ]] && { echo "--asterisk-bin : $AST_BIN introuvable" >&2; exit 2; }
[[ -n "$AST_TARBALL" && ! -f "$AST_TARBALL" ]] && { echo "--asterisk-tarball : $AST_TARBALL introuvable" >&2; exit 2; }

# ---------- Journal ----------
if [[ $DRY_RUN -eq 1 ]]; then LOG="$(mktemp /tmp/astrapbx-diagnostic.XXXXXX.log)"; else mkdir -p "$DIR/logs"; LOG="$DIR/logs/install.log"; fi
exec > >(tee -a "$LOG") 2>&1
B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'
[[ -t 1 ]] || { B=; G=; Y=; R=; N=; }
say()  { printf '%s\n' "$*"; }
step() { printf '\n%s== %s ==%s\n' "$B" "$*" "$N"; }
CHECKS=()
check() { # check ID STATUT(ok|warn|fail|info) LIBELLÉ [DÉTAIL]
  local id="$1" st="$2" label="$3" detail="${4:-}" c
  case "$st" in ok) c="$G[ OK ]$N" ;; warn) c="$Y[ !! ]$N" ;; fail) c="$R[ÉCHEC]$N" ;; *) c="[info]" ;; esac
  printf '  %s %s%s\n' "$c" "$label" "${detail:+ : $detail}"
  CHECKS+=("$(json_obj id "$id" status "$st" label "$label" detail "$detail")")
}
json_esc() { local s="${1//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/ }"; s="${s//$'\t'/ }"; printf '%s' "$s"; }
json_obj() { local out="{" sep=""; while [[ $# -gt 1 ]]; do out+="$sep\"$1\":\"$(json_esc "$2")\""; sep=","; shift 2; done; printf '%s}' "$out"; }
ask() { # ask "Question" défaut → réponse
  local q="$1" def="$2" r
  if [[ $YES -eq 1 || ! -t 0 ]]; then printf '%s\n' "$def"; return; fi
  read -r -p "$q [$def] " r </dev/tty || true; printf '%s\n' "${r:-$def}"
}
die() { printf '%sErreur : %s%s\n' "$R" "$*" "$N"; say "Journal : $LOG"; exit 1; }
trap 'die "échec à la ligne $LINENO (commande : $BASH_COMMAND)"' ERR

say "${B}AstraPBX ${AP_VERSION}${N} · $( [[ $DRY_RUN -eq 1 ]] && echo 'diagnostic (aucune modification)' || echo 'installation' ) · mode $( [[ $MODE == native ]] && echo 'natif (sans Docker)' || echo Docker) · $(date '+%d/%m/%Y %H:%M')"
say "Sources : $SRC · Dossier : $DIR · Journal : $LOG"

# =============================================================================
# 1. Diagnostic (lecture seule)
# =============================================================================
step "Diagnostic du serveur"
IS_ROOT=0; [[ $EUID -eq 0 ]] && IS_ROOT=1
if [[ $IS_ROOT -eq 1 ]]; then check root ok "Droits administrateur"; else check root "$([[ $DRY_RUN -eq 1 ]] && echo warn || echo fail)" "Droits administrateur" "relancez avec sudo"; fi

OS_ID="inconnu"; OS_VER=""; OS_NAME="inconnu"
if [[ -r /etc/os-release ]]; then . /etc/os-release; OS_ID="${ID:-?}"; OS_VER="${VERSION_ID:-}"; OS_NAME="${PRETTY_NAME:-$OS_ID}"; fi
case "$OS_ID:$OS_VER" in
  debian:12|debian:13|ubuntu:22.04|ubuntu:24.04|ubuntu:26.04|rhel:9*|almalinux:9*|rocky:9*) check os ok "Système" "$OS_NAME" ;;
  *) check os warn "Système" "$OS_NAME (non testé : Debian 12/13, Ubuntu 22.04/24.04, RHEL/Alma/Rocky 9)" ;;
esac
ARCH="$(uname -m)"; [[ "$ARCH" =~ ^(x86_64|aarch64)$ ]] && check arch ok "Architecture" "$ARCH" || check arch warn "Architecture" "$ARCH non testée"

CPUS="$(nproc 2>/dev/null || echo 1)"; MEM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
[[ $CPUS -ge 2 ]] && check cpu ok "Processeurs" "$CPUS" || check cpu warn "Processeurs" "$CPUS (2 recommandés)"
[[ $MEM_MB -ge 2000 ]] && check ram ok "Mémoire" "$MEM_MB Mo" || check ram warn "Mémoire" "$MEM_MB Mo (2 Go recommandés, la compilation d'Asterisk est longue en dessous)"
PARENT="$DIR"; while [[ ! -d "$PARENT" ]]; do PARENT="$(dirname "$PARENT")"; done
DISK_GB="$(df -Pk "$PARENT" | awk 'NR==2 {print int($4/1048576)}')"
[[ $DISK_GB -ge 10 ]] && check disk ok "Espace disque libre ($PARENT)" "$DISK_GB Go" || check disk warn "Espace disque libre ($PARENT)" "$DISK_GB Go (10 Go recommandés)"

HAVE_DOCKER=0; HAVE_COMPOSE=0
if [[ $MODE == native ]]; then
  command -v docker >/dev/null 2>&1 && check docker info "Docker" "présent, non utilisé en mode natif"
elif command -v docker >/dev/null 2>&1; then
  HAVE_DOCKER=1; check docker ok "Docker" "$(docker --version 2>/dev/null | sed 's/Docker version //')"
  if docker compose version >/dev/null 2>&1; then HAVE_COMPOSE=1; check compose ok "Docker Compose" "$(docker compose version --short 2>/dev/null)"; else check compose warn "Docker Compose" "plugin « docker compose » absent"; fi
  if [[ $IS_ROOT -eq 1 ]] && ! docker info >/dev/null 2>&1; then check dockerd warn "Service Docker" "installé mais injoignable (systemctl start docker)"; fi
else
  check docker "$([[ $INSTALL_DOCKER -eq 1 ]] && echo info || echo warn)" "Docker" "absent$([[ $INSTALL_DOCKER -eq 1 ]] && echo ', sera installé' || echo ' (option --install-docker pour l’installer)')"
fi

# ---------- Mode natif : moteurs utilisés et services à ne pas toucher ----------
HAVE_SYSTEMD=0; [[ -d /run/systemd/system ]] && HAVE_SYSTEMD=1
NGINX_VER=""; MYSQL_DESC=""; PG_BINDIR=""; NODE_SYS=""
find_pg_bindir() { # PostgreSQL ≥ 13 le plus récent déjà présent (binaires serveur)
  local d best="" bv=0 v
  for d in /usr/lib/postgresql/*/bin /usr/pgsql-*/bin /usr/bin; do
    [[ -x "$d/initdb" && -x "$d/postgres" ]] || continue
    v="$("$d/postgres" -V 2>/dev/null | grep -oE '[0-9]+' | head -1)"; [[ -n "$v" && $v -ge 13 && $v -gt $bv ]] && { best="$d"; bv=$v; }
  done
  printf '%s' "$best"
}
asterisk_layout() { # binaire → "dossier_modules|dossier_données_de_base"
  local bin="$1" pre mod="" data="" c
  pre="$(cd "$(dirname "$(readlink -f "$bin")")/.." && pwd)"
  for c in "$pre/lib/asterisk/modules" "$pre/lib64/asterisk/modules" /usr/lib/x86_64-linux-gnu/asterisk/modules /usr/lib/aarch64-linux-gnu/asterisk/modules /usr/lib64/asterisk/modules /usr/lib/asterisk/modules; do
    [[ -f "$c/res_pjsip.so" ]] && { mod="$c"; break; }
  done
  # Données de base (sons, documentation XML, http statique) : parfois réparties entre /var/lib et /usr/share
  for c in "$pre/var/lib/asterisk" "$pre/share/asterisk" /var/lib/asterisk /usr/share/asterisk; do [[ -d "$c" && ! "$c" -ef "${DIR:-/nonexistent}/asterisk/var" ]] && data+="${data:+:}$c"; done
  [[ -n "$mod" ]] || return 1
  printf '%s|%s' "$mod" "$data"
}
if [[ $MODE == native ]]; then
  [[ $HAVE_SYSTEMD -eq 1 ]] && check systemd ok "systemd" "services astrapbx-postgres, astrapbx-asterisk, astrapbx-api" || check systemd warn "systemd" "absent : services lancés par « astrapbx start », sans redémarrage automatique"
  if command -v nginx >/dev/null 2>&1; then
    NGINX_VER="$(nginx -v 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
    check nginx info "nginx" "$NGINX_VER détecté · non modifié, vhost fourni dans $DIR/nginx/astrapbx.conf"
  else check nginx warn "nginx" "absent : installez-le vous-même ; le vhost est fourni dans $DIR/nginx/astrapbx.conf"; fi
  for b in mariadbd mysqld; do
    if command -v "$b" >/dev/null 2>&1 || [[ -x "/usr/sbin/$b" ]]; then MYSQL_DESC="$("$( command -v "$b" || echo "/usr/sbin/$b")" --version 2>/dev/null | sed -E 's/^.*Ver //; s/ for .*//' | head -1)"; break; fi
  done
  [[ -z "$MYSQL_DESC" && -d /etc/mysql ]] && MYSQL_DESC="configuration /etc/mysql présente"
  check mysql info "MySQL/MariaDB" "${MYSQL_DESC:-absent} · non utilisé ni modifié (AstraPBX a sa propre base PostgreSQL)"
  PG_BINDIR="$(find_pg_bindir)"
  if [[ -n "$PG_BINDIR" ]]; then check pg ok "PostgreSQL (binaires)" "$("$PG_BINDIR/postgres" -V | awk '{print $3}') dans $PG_BINDIR · cluster dédié dans $DIR/data/postgres, le cluster système n'est pas touché"
  else check pg info "PostgreSQL (binaires)" "absents : le paquet postgresql sera installé, sans créer de cluster système"; fi
  for n in "$(command -v node 2>/dev/null)" /usr/bin/node /usr/local/bin/node; do
    [[ -n "$n" && -x "$n" ]] || continue
    nv="$("$n" -v 2>/dev/null | sed 's/^v//')"; [[ "${nv%%.*}" =~ ^[0-9]+$ && ${nv%%.*} -ge 22 ]] && { NODE_SYS="$n"; break; }
  done
  [[ -n "$NODE_SYS" ]] && check node ok "Node.js" "$("$NODE_SYS" -v) (système)" || check node info "Node.js" "22 absent : distribution officielle installée dans $DIR/node (le Node.js système n'est pas touché)"
  if [[ -n "$AST_BIN" ]]; then
    av="$("$AST_BIN" -V 2>/dev/null | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -1)"
    if ! asterisk_layout "$AST_BIN" >/dev/null; then check ast_bin fail "Asterisk fourni" "$AST_BIN : modules introuvables"; PORT_FAIL=1
    elif printf '%s\n%s\n' 22.2 "$av" | sort -V -C; then check ast_bin ok "Asterisk fourni" "$av, instance séparée avec sa propre configuration"
    else check ast_bin warn "Asterisk fourni" "$av : 22.2 ou plus recommandé (authentification SIP « digest »)"; fi
  elif [[ -x "$DIR/asterisk/opt/sbin/asterisk" ]]; then check ast_bin ok "Asterisk d'AstraPBX" "$("$DIR/asterisk/opt/sbin/asterisk" -V 2>/dev/null), conservé"
  else check ast_bin info "Asterisk" "compilé depuis les sources ($ASTERISK_VERSION) dans $DIR/asterisk/opt$([[ -n "$AST_TARBALL" ]] && echo " depuis $AST_TARBALL")"; fi
  if [[ -f "$DIR/.env" ]] && ! grep -q '^DEPLOY_MODE=native' "$DIR/.env"; then check mode_conflict fail "Installation existante" "$DIR est une installation Docker : désinstallez-la d'abord (les sauvegardes se restaurent avec astrapbx restore)"; PORT_FAIL=1; fi
elif [[ -f "$DIR/.env" ]] && grep -q '^DEPLOY_MODE=native' "$DIR/.env"; then check mode_conflict fail "Installation existante" "$DIR est une installation native : désinstallez-la d'abord"; PORT_FAIL=1
fi

# Asterisk / FreePBX déjà présents
AST_PRESENT=0; AST_ACTIVE=0; AST_DETAIL=""
if command -v asterisk >/dev/null 2>&1 || [[ -d /etc/asterisk ]] || pgrep -x asterisk >/dev/null 2>&1; then
  AST_PRESENT=1
  AST_DETAIL="$(command -v asterisk >/dev/null 2>&1 && asterisk -V 2>/dev/null || echo 'configuration /etc/asterisk présente')"
  if pgrep -x asterisk >/dev/null 2>&1; then AST_ACTIVE=1; AST_DETAIL+=", en cours d'exécution"; fi
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx astrapbx-asterisk; then AST_DETAIL="Asterisk d'AstraPBX (mise à jour)"; AST_PRESENT=0; AST_ACTIVE=0; fi
  # Seul l'Asterisk d'AstraPBX (utilisateur astrapbx) tourne : c'est une mise à jour
  if id astrapbx >/dev/null 2>&1 && pgrep -u astrapbx -x asterisk >/dev/null 2>&1; then
    others="$(pgrep -x asterisk | xargs -r ps -o user= -p | grep -cv '^astrapbx$' || true)"
    if [[ "${others:-0}" -eq 0 ]]; then
      AST_ACTIVE=0
      if command -v asterisk >/dev/null 2>&1 || [[ -d /etc/asterisk ]]; then AST_DETAIL="${AST_DETAIL%%, en cours*} (arrêté ou inactif ; celui qui tourne est celui d'AstraPBX)"; else AST_PRESENT=0; AST_DETAIL="Asterisk d'AstraPBX (mise à jour)"; fi
    fi
  fi
fi
if [[ -f /etc/freepbx.conf ]] || command -v fwconsole >/dev/null 2>&1; then check freepbx warn "FreePBX détecté" "AstraPBX cohabite sur d'autres ports, sans toucher à FreePBX"; fi
if [[ $AST_PRESENT -eq 1 ]]; then check asterisk warn "Asterisk existant" "$AST_DETAIL · choix : $( [[ $EXISTING_ASTERISK == stop ]] && echo 'arrêt et désactivation (restauré à la désinstallation)' || echo 'cohabitation, ports SIP différents si besoin')"; else check asterisk ok "Aucun autre Asterisk" "${AST_DETAIL}"; fi

# Ports
# Ports en écoute : ss si présent, sinon lecture directe de /proc/net (TCP LISTEN = 0A, UDP non connecté = 07)
listen_ports() {
  local proto="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -H -ln"${proto:0:1}" 2>/dev/null | awk '{print $4}' | sed -E 's/.*:([0-9]+)$/\1/' | sort -un
  else
    local st; [[ $proto == tcp ]] && st=0A || st=07
    cat /proc/net/"$proto" /proc/net/"${proto}6" 2>/dev/null | awk -v st="$st" '$4==st {split($2,a,":"); print a[2]}' | while read -r h; do echo $((16#$h)); done | sort -un
  fi
}
LISTEN_TCP="$(listen_ports tcp || true)"
LISTEN_UDP="$(listen_ports udp || true)"
# Ports déjà utilisés par une installation AstraPBX existante : ils restent valables
OURS=""
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^astrapbx-'; then UPGRADE_RUNNING=1
elif [[ -f "$DIR/.env" ]] && id astrapbx >/dev/null 2>&1 && pgrep -u astrapbx >/dev/null 2>&1; then UPGRADE_RUNNING=1
else UPGRADE_RUNNING=0; fi
busy() { local proto="$1" p="$2"; [[ $UPGRADE_RUNNING -eq 1 ]] && return 1; if [[ $proto == tcp ]]; then grep -qx "$p" <<<"$LISTEN_TCP"; else grep -qx "$p" <<<"$LISTEN_UDP"; fi; }
next_free() { local proto="$1" p="$2"; while busy "$proto" "$p" || { [[ $proto == both ]] && { busy tcp "$p" || busy udp "$p"; }; }; do p=$((p+1)); done; printf '%s' "$p"; }
pick_port() { # VAR proto libellé alternative_de_départ
  local var="$1" proto="$2" label="$3" alt="$4" cur="${!1}" isbusy=0
  if [[ $proto == both ]]; then { busy tcp "$cur" || busy udp "$cur"; } && isbusy=1; else busy "$proto" "$cur" && isbusy=1; fi
  if [[ $isbusy -eq 0 ]]; then check "port_$var" ok "Port $label" "$cur libre"; return; fi
  if [[ -n "${USER_SET[$var]:-}" ]]; then check "port_$var" fail "Port $label" "$cur demandé mais occupé"; PORT_FAIL=1; return; fi
  local free; free="$(next_free "$proto" "$alt")"
  printf -v "$var" '%s' "$free"
  check "port_$var" warn "Port $label" "$cur occupé, $free retenu à la place"
}
PORT_FAIL=0
# Si l'Asterisk existant est arrêté, ses ports SIP se libèrent
if [[ $AST_ACTIVE -eq 1 && $EXISTING_ASTERISK == stop ]]; then AST_PORTS_FREE=1; else AST_PORTS_FREE=0; fi
if [[ $MODE == native ]]; then
  check port_HTTPS_PORT info "Ports HTTP/HTTPS" "$HTTP_PORT/$HTTPS_PORT tenus par votre nginx (inscrits dans le vhost fourni)"
  pick_port API_PORT tcp "Console (127.0.0.1, derrière nginx)" 3001
else
  pick_port HTTP_PORT tcp "HTTP (redirection)" 8080
  pick_port HTTPS_PORT tcp "HTTPS (console)" 8443
fi
if [[ $AST_PORTS_FREE -eq 1 ]]; then check port_SIP_PORT info "Port SIP" "$SIP_PORT (libéré par l'arrêt de l'Asterisk existant)"; check port_SIP_TLS_PORT info "Port SIP TLS" "$SIP_TLS_PORT"; else
  pick_port SIP_PORT both "SIP UDP/TCP" 5160; pick_port SIP_TLS_PORT tcp "SIP TLS" 5161; fi
pick_port PG_PORT tcp "PostgreSQL interne (127.0.0.1)" 5434
pick_port AMI_PORT tcp "AMI interne" 5039
pick_port ARI_PORT tcp "ARI interne" 8089
RTP_BUSY="$(awk -v a="$RTP_START" -v b="$RTP_END" '$1>=a && $1<=b' <<<"$LISTEN_UDP" | head -5 | tr '\n' ' ')"
if [[ -n "$RTP_BUSY" && $AST_PORTS_FREE -eq 0 && $UPGRADE_RUNNING -eq 0 ]]; then
  RTP_START=30000; RTP_END=40000; check rtp warn "Plage RTP" "10000-20000 en partie occupée ($RTP_BUSY), 30000-40000 retenue"
else check rtp ok "Plage RTP" "$RTP_START-$RTP_END UDP"; fi

# Réseau Docker dédié : le sous-réseau ne doit chevaucher aucune route
if [[ $MODE == native ]]; then SUBNET="127.0.0.1/32"
elif command -v ip >/dev/null 2>&1; then
  base="${SUBNET%.*}"; base="${base%.*}"
  if ip route 2>/dev/null | grep -v astrapbx0 | grep -q "^${SUBNET%/*}\b\|${SUBNET%.*}\."; then
    if [[ -n "${USER_SET[SUBNET]:-}" ]]; then check subnet fail "Réseau interne" "$SUBNET déjà routé sur ce serveur"; PORT_FAIL=1
    else for n in 251 252 253 254; do cand="172.31.$n.0/24"; ip route | grep -q "172.31.$n\." || { check subnet warn "Réseau interne" "$SUBNET déjà utilisé, $cand retenu"; SUBNET="$cand"; break; }; done; fi
  else check subnet ok "Réseau interne" "$SUBNET (pont astrapbx0)"; fi
fi
GATEWAY="${SUBNET%.*}.1"

# Pare-feu existant (jamais modifié)
FW_DESC=""
command -v ufw >/dev/null 2>&1 && FW_DESC+="ufw $(ufw status 2>/dev/null | head -1 | awk '{print $2}') "
command -v firewall-cmd >/dev/null 2>&1 && FW_DESC+="firewalld $(firewall-cmd --state 2>/dev/null || echo inactif) "
command -v nft >/dev/null 2>&1 && [[ $IS_ROOT -eq 1 ]] && FW_DESC+="nftables ($(nft list tables 2>/dev/null | wc -l) tables) "
command -v iptables >/dev/null 2>&1 || { [[ $FIREWALL -eq 1 ]] && check iptables warn "iptables" "absent : bannissements SIP inactifs"; FIREWALL=0; }
check firewall info "Pare-feu existant" "${FW_DESC:-aucun détecté} · non modifié, AstraPBX ajoute sa propre chaîne ASTRAPBX$([[ $FIREWALL -eq 0 ]] && echo ' (désactivée)')"
if [[ $OPEN_PORTS -eq 0 && -n "$FW_DESC" ]]; then check fw_ports info "Ouverture des ports" "à faire dans votre pare-feu : TCP $HTTPS_PORT, UDP/TCP $SIP_PORT, TCP $SIP_TLS_PORT, UDP $RTP_START-$RTP_END (ou --open-ports)"; fi

# Divers
if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce 2>/dev/null)" == Enforcing ]]; then check selinux warn "SELinux" "actif : les volumes sont montés avec l'option :z si nécessaire"; fi
if command -v timedatectl >/dev/null 2>&1; then
  [[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" == yes ]] && check ntp ok "Heure synchronisée (NTP)" || check ntp warn "Heure synchronisée (NTP)" "non : les codes de double authentification peuvent échouer"
fi
UPGRADE=0; [[ -f "$DIR/.env" ]] && { UPGRADE=1; check upgrade info "Installation existante" "$DIR : mise à jour en conservant données et secrets"; }
[[ -z "$PUBLIC_HOST" ]] && PUBLIC_HOST="$(hostname -f 2>/dev/null || hostname)"
check host info "Nom public" "$PUBLIC_HOST"

write_report() { # write_report fichier statut
  local f="$1" st="$2" checks; checks="$(IFS=,; printf '%s' "${CHECKS[*]}")"
  cat > "$f" <<EOF
{"generatedAt":"$(date -Iseconds)","version":"$AP_VERSION","status":"$st","host":"$(json_esc "$(hostname)")","os":"$(json_esc "$OS_NAME")","mode":"$MODE","installDir":"$DIR",
"checks":[${checks}],
"ports":{"HTTPS":$HTTPS_PORT,"HTTP":$HTTP_PORT,$( [[ $MODE == native ]] && echo "\"Console (127.0.0.1)\":$API_PORT,")"SIP":$SIP_PORT,"SIP TLS":$SIP_TLS_PORT,"RTP début":$RTP_START,"RTP fin":$RTP_END,"PostgreSQL (local)":$PG_PORT,"AMI (interne)":$AMI_PORT,"ARI (interne)":$ARI_PORT},
"choices":{"Asterisk existant":"$( [[ $AST_PRESENT -eq 1 ]] && echo "$EXISTING_ASTERISK" || echo 'aucun')","Pare-feu ASTRAPBX":"$( [[ $FIREWALL -eq 1 ]] && echo activé || echo désactivé)","Ouverture des ports":"$( [[ $OPEN_PORTS -eq 1 ]] && echo 'par AstraPBX' || echo 'à faire par l’administrateur')",$( [[ $MODE == native ]] && printf '"nginx":"%s","MySQL/MariaDB":"%s",' "vhost fourni ($DIR/nginx/astrapbx.conf), nginx non modifié" "non utilisé ni modifié" || printf '"Réseau interne":"%s",' "$SUBNET")"Nom public":"$(json_esc "$PUBLIC_HOST")","Certificat":"$( [[ -n "$CERT" ]] && echo fourni || echo auto-signé)"}}
EOF
}

if [[ $DRY_RUN -eq 1 ]]; then
  R_FILE="${LOG%.log}.json"; write_report "$R_FILE" "diagnostic"
  step "Diagnostic terminé : aucune modification"
  say "Rapport : $R_FILE"
  [[ $PORT_FAIL -eq 1 ]] && say "${R}Au moins un port demandé est occupé : choisissez-en un autre.${N}"
  exit 0
fi

[[ $IS_ROOT -eq 1 ]] || die "l'installation demande les droits administrateur (sudo)"
[[ $PORT_FAIL -eq 0 ]] || die "un port ou un réseau demandé est déjà utilisé (voir ci-dessus)"

# =============================================================================
# 2. Confirmation
# =============================================================================
step "Choix retenus"
say "  Console      : https://$PUBLIC_HOST$( [[ $HTTPS_PORT != 443 ]] && echo ":$HTTPS_PORT" || true)"
say "  SIP          : UDP/TCP $SIP_PORT · TLS $SIP_TLS_PORT · RTP $RTP_START-$RTP_END"
say "  Données      : $DIR"
[[ $AST_ACTIVE -eq 1 && $EXISTING_ASTERISK == stop ]] && say "  ${Y}L'Asterisk existant sera arrêté et désactivé (réactivé par uninstall.sh).${N}"
[[ $MODE == native ]] && say "  Mode natif   : console sur 127.0.0.1:$API_PORT, vhost nginx fourni (nginx et MySQL/MariaDB non modifiés)"
[[ "$(ask "Continuer l'installation ? (o/n)" o)" =~ ^[oOyY] ]] || { say "Installation annulée, rien n'a été modifié."; exit 0; }

# Asterisk existant : arrêt uniquement sur demande explicite
stop_existing_asterisk() {
  [[ $AST_ACTIVE -eq 1 && $EXISTING_ASTERISK == stop ]] || return 0
  step "Arrêt de l'Asterisk existant"
  if systemctl is-enabled asterisk >/dev/null 2>&1; then echo "ASTERISK_WAS_ENABLED=1" >> "$DIR/.install-state.tmp"; fi
  systemctl stop asterisk 2>/dev/null || true; systemctl disable asterisk 2>/dev/null || true
  echo "STOPPED_EXISTING_ASTERISK=1" >> "$DIR/.install-state.tmp"
  say "  Asterisk existant arrêté et désactivé (sa configuration /etc/asterisk n'est pas touchée)"
}

if [[ $MODE == native ]]; then
  stop_existing_asterisk
  # shellcheck source=native/install-native.sh
  . "$SRC/deploy/native/install-native.sh"
  exit 0
fi

# =============================================================================
# 3. Docker
# =============================================================================
if [[ $HAVE_DOCKER -eq 0 || $HAVE_COMPOSE -eq 0 ]]; then
  [[ $INSTALL_DOCKER -eq 1 ]] || die "Docker et le plugin Compose sont nécessaires (relancez avec --install-docker, ou installez-les)"
  step "Installation de Docker (paquets de la distribution)"
  case "$OS_ID" in
    debian|ubuntu) apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2 || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-plugin ;;
    rhel|almalinux|rocky) dnf install -y -q moby-engine docker-compose-plugin 2>/dev/null || die "installez Docker CE : https://docs.docker.com/engine/install/" ;;
    *) die "installation automatique de Docker non prise en charge sur $OS_NAME" ;;
  esac
  systemctl enable --now docker
  echo "INSTALLED_DOCKER=1" >> "$DIR/.install-state.tmp"
fi
docker info >/dev/null 2>&1 || die "le service Docker ne répond pas"

# =============================================================================
# 4. Dossiers, sources, secrets, certificats
# =============================================================================
step "Préparation de $DIR"
umask 027
mkdir -p "$DIR"/{src,data/postgres,data/console,asterisk/etc,asterisk/lib,asterisk/sounds,asterisk/moh,asterisk/spool,logs/asterisk,logs/nginx,certs,secrets,backups}
# Copie des sources (sans node_modules ni .git) : l'installation ne dépend plus du dossier d'origine
if [[ "$SRC" != "$DIR/src" ]]; then
  tar -C "$SRC" --exclude=node_modules --exclude=.git --exclude='*/dist' --exclude='apps/api/data' --exclude='apps/api/.env' -cf - . | tar -C "$DIR/src" -xf -
fi
chown -R 1000:1000 "$DIR"/asterisk "$DIR"/data/console "$DIR"/logs/asterisk
chmod 750 "$DIR"/secrets

rand() { openssl rand -hex "${1:-24}"; }
if [[ -f "$DIR/.env" ]]; then set -a; . "$DIR/.env"; set +a; fi
cat > "$DIR/.env" <<EOF
# AstraPBX : généré par install.sh le $(date '+%d/%m/%Y %H:%M'). Les secrets sont conservés lors des mises à jour.
ASTRAPBX_VERSION=$AP_VERSION
ASTRAPBX_DIR=$DIR
ASTRAPBX_SRC=$DIR/src
ASTERISK_VERSION=$ASTERISK_VERSION
TZ=$(timedatectl show -p Timezone --value 2>/dev/null || echo Europe/Paris)
PUBLIC_HOST=$PUBLIC_HOST
PUBLIC_URL=https://$PUBLIC_HOST$( [[ $HTTPS_PORT != 443 ]] && echo ":$HTTPS_PORT" || true)
HTTP_BIND=$HTTP_BIND
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
SIP_PORT=$SIP_PORT
SIP_TLS_PORT=$SIP_TLS_PORT
RTP_START=$RTP_START
RTP_END=$RTP_END
PG_PORT=$PG_PORT
AMI_PORT=$AMI_PORT
ARI_PORT=$ARI_PORT
ASTRAPBX_SUBNET=$SUBNET
ASTRAPBX_GATEWAY=$GATEWAY
DB_PASSWORD=${DB_PASSWORD:-$(rand)}
SECRET_KEY=${SECRET_KEY:-$(rand 32)}
AMI_SECRET=${AMI_SECRET:-$(rand)}
ARI_PASSWORD=${ARI_PASSWORD:-$(rand)}
SMTP_HOST=${SMTP_HOST}
SMTP_PORT=${SMTP_PORT}
SMTP_USER=${SMTP_USER}
SMTP_PASSWORD=${SMTP_PASSWORD}
SMTP_FROM=${SMTP_FROM:-pbx@$PUBLIC_HOST}
FIREWALL=$FIREWALL
OPEN_PORTS=$OPEN_PORTS
EOF
chmod 600 "$DIR/.env"
say "  Secrets générés dans $DIR/.env (lisible par root uniquement)"

if [[ -n "$CERT" && -n "$KEY" ]]; then
  install -m 644 "$CERT" "$DIR/certs/fullchain.pem"; install -m 640 "$KEY" "$DIR/certs/privkey.pem"; say "  Certificat fourni installé"
elif [[ ! -f "$DIR/certs/fullchain.pem" ]]; then
  openssl req -x509 -newkey rsa:3072 -sha256 -days 825 -nodes -subj "/CN=$PUBLIC_HOST/O=AstraPBX" \
    -addext "subjectAltName=DNS:$PUBLIC_HOST$(hostname -I 2>/dev/null | awk '{for(i=1;i<=NF;i++) printf ",IP:%s",$i}')" \
    -keyout "$DIR/certs/privkey.pem" -out "$DIR/certs/fullchain.pem" 2>/dev/null
  say "  Certificat auto-signé créé (remplaçable : $DIR/certs/fullchain.pem et privkey.pem)"
fi
chgrp 1000 "$DIR"/certs/privkey.pem && chmod 640 "$DIR"/certs/privkey.pem

stop_existing_asterisk

# =============================================================================
# 5. Construction et démarrage
# =============================================================================
step "Construction des images (la première compilation d'Asterisk prend 10 à 30 minutes)"
: > "$DIR/install-report.json"
COMPOSE=(docker compose --env-file "$DIR/.env" -f "$DIR/src/deploy/docker-compose.yml" -p astrapbx)
"${COMPOSE[@]}" build
step "Démarrage des services"
"${COMPOSE[@]}" up -d
say "  Attente de la console…"
for i in $(seq 1 60); do
  st="$(docker inspect -f '{{.State.Health.Status}}' astrapbx-api 2>/dev/null || echo starting)"
  [[ "$st" == healthy ]] && break
  sleep 5
done
[[ "$st" == healthy ]] && check api ok "Console démarrée" || check api warn "Console démarrée" "état $st après 5 minutes (astrapbx logs api)"
ast="$(docker inspect -f '{{.State.Health.Status}}' astrapbx-asterisk 2>/dev/null || echo absent)"
[[ "$ast" == healthy || "$ast" == starting ]] && check asterisk_up ok "Asterisk démarré" "$ast" || check asterisk_up warn "Asterisk démarré" "$ast (astrapbx logs asterisk)"

# =============================================================================
# 6. Pare-feu, commande astrapbx, état d'installation
# =============================================================================
if [[ $FIREWALL -eq 1 ]]; then
  step "Pare-feu : chaîne ASTRAPBX"
  install -m 755 "$DIR/src/deploy/firewall/astrapbx-firewall.sh" /usr/local/sbin/astrapbx-firewall
  sed "s#@DIR@#$DIR#g" "$DIR/src/deploy/firewall/astrapbx-firewall.service" > /etc/systemd/system/astrapbx-firewall.service
  systemctl daemon-reload && systemctl enable --now astrapbx-firewall.service
  check fw_chain ok "Chaîne de pare-feu ASTRAPBX" "bannissements SIP synchronisés toutes les 30 s"
fi
ln -sf "$DIR/src/deploy/bin/astrapbx" /usr/local/bin/astrapbx
chmod 755 "$DIR/src/deploy/bin/astrapbx" "$DIR/src/deploy/uninstall.sh"
{ [[ -f "$DIR/.install-state" ]] && cat "$DIR/.install-state"; [[ -f "$DIR/.install-state.tmp" ]] && cat "$DIR/.install-state.tmp"; echo "INSTALLED_AT=$(date -Iseconds)"; echo "FIREWALL_UNIT=$FIREWALL"; echo "CLI_LINK=/usr/local/bin/astrapbx"; } | sort -u -t= -k1,1 > "$DIR/.install-state.new"
mv "$DIR/.install-state.new" "$DIR/.install-state"; rm -f "$DIR/.install-state.tmp"

write_report "$DIR/install-report.json" "installed"
chmod 644 "$DIR/install-report.json"

step "Installation terminée"
URL="https://$PUBLIC_HOST$( [[ $HTTPS_PORT != 443 ]] && echo ":$HTTPS_PORT" || true)"
say "  Ouvrez ${B}$URL${N} : l'assistant crée le compte super-administrateur."
say "  Commandes : astrapbx status | logs | backup | restore | diag | uninstall"
say "  Rapport : $DIR/install-report.json · Journal : $LOG"
[[ $OPEN_PORTS -eq 0 && -n "$FW_DESC" ]] && say "  ${Y}Pensez à ouvrir dans votre pare-feu : TCP $HTTPS_PORT, UDP/TCP $SIP_PORT, TCP $SIP_TLS_PORT, UDP $RTP_START-$RTP_END.${N}"
exit 0
