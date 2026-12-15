# shellcheck shell=bash
# =============================================================================
# AstraPBX : installation native (sans Docker). Fichier chargé par deploy/install.sh
# après le diagnostic et la confirmation ; il réutilise ses variables et fonctions.
#
# Tout est installé dans $DIR :
#   $DIR/asterisk/opt     Asterisk 24 compilé (ou --asterisk-bin pour un binaire existant)
#   $DIR/asterisk/etc     configuration propre à cette instance (lancée avec -C)
#   $DIR/data/postgres    cluster PostgreSQL dédié, 127.0.0.1:$PG_PORT
#   $DIR/app              console (Node.js), 127.0.0.1:$API_PORT
#   $DIR/nginx            vhost nginx à activer par l'administrateur
# Jamais modifiés : nginx (paquet et /etc/nginx), MySQL/MariaDB (paquets, /etc/mysql,
# /etc/my.cnf*), l'Asterisk système et /etc/asterisk, le cluster PostgreSQL système.
# Ajouts hors de $DIR, retirés par uninstall.sh : utilisateur système astrapbx,
# unités systemd astrapbx-*, lien /usr/local/bin/astrapbx, chaîne de pare-feu ASTRAPBX.
# =============================================================================

NATIVE_USER="astrapbx"
AST_PREFIX="$DIR/asterisk/opt"
STATE_TMP="$DIR/.install-state.tmp"
state() { echo "$1" >> "$STATE_TMP"; }
as_astrapbx() { runuser -u "$NATIVE_USER" -- "$@"; }

# Empreinte des configurations protégées, comparée en fin d'installation.
# Un lien symbolique compte pour sa cible (texte) et n'est pas suivi : le lien de l'administrateur
# vers notre vhost ne change pas quand nous régénérons ce vhost.
fingerprint_of() {
  local d
  for d in "$@"; do
    [[ -e "$d" || -L "$d" ]] || continue
    find "$d" -xdev -type l -printf 'lien %p -> %l\n' 2>/dev/null | sort
    find "$d" -xdev -type f -print0 2>/dev/null | sort -z | xargs -0r sha256sum 2>/dev/null
  done | sha256sum | cut -c1-16
}
FP_NGINX_BEFORE="$(fingerprint_of /etc/nginx)"
FP_MYSQL_BEFORE="$(fingerprint_of /etc/mysql /etc/my.cnf /etc/my.cnf.d)"
FP_AST_BEFORE="$(fingerprint_of /etc/asterisk)"
PKG_STATE_BEFORE="$(dpkg-query -W -f '${Package} ${Version}\n' 2>/dev/null | grep -E '^(nginx|mysql|mariadb|default-mysql|percona|galera)' || rpm -qa 2>/dev/null | grep -E '^(nginx|mysql|mariadb|percona|galera)' || true)"

# =============================================================================
# 3. Paquets système (sans nginx ni MySQL/MariaDB)
# =============================================================================
step "Paquets système"
FORBIDDEN_RE='^(nginx|libnginx|mysql|mariadb|default-mysql|percona|galera)'
RUNTIME_PKGS=(ffmpeg espeak-ng msmtp openssl curl ca-certificates xz-utils tar util-linux)
BUILD_PKGS=(build-essential pkg-config bzip2 patch python3 libedit-dev libjansson-dev libxml2-dev uuid-dev libsqlite3-dev libssl-dev libsrtp2-dev libpq-dev
  libcurl4-openssl-dev libspeex-dev libspeexdsp-dev libogg-dev libvorbis-dev libopus-dev libopusfile-dev libgsm1-dev libsndfile1-dev libncurses-dev)
PKGS=("${RUNTIME_PKGS[@]}")
[[ -z "$PG_BINDIR" ]] && PKGS+=(postgresql)
[[ -z "$AST_BIN" && ! -x "$AST_PREFIX/sbin/asterisk" ]] && PKGS+=("${BUILD_PKGS[@]}")
[[ $AST_REBUILD -eq 1 && -z "$AST_BIN" ]] && PKGS+=("${BUILD_PKGS[@]}")
case "$OS_ID" in
  debian|ubuntu)
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    # Garde-fou : on simule d'abord, et on refuse si un paquet nginx ou MySQL/MariaDB serait installé ou modifié
    SIM="$(apt-get -s install --no-install-recommends "${PKGS[@]}" 2>&1)" || die "simulation apt impossible : $(tail -3 <<<"$SIM")"
    BAD="$(awk '/^(Inst|Remv|Purg) /{print $2}' <<<"$SIM" | grep -E "$FORBIDDEN_RE" || true)"
    [[ -z "$BAD" ]] || die "ces paquets toucheraient nginx ou MySQL/MariaDB, installation arrêtée : $(tr '\n' ' ' <<<"$BAD")"
    # Le paquet postgresql crée d'habitude un cluster « main » sur 5432 : on l'en empêche le temps de l'installation
    PG_DROPIN=""
    if [[ -z "$PG_BINDIR" ]] && ! dpkg -s postgresql-common >/dev/null 2>&1; then
      mkdir -p /etc/postgresql-common/createcluster.d
      PG_DROPIN=/etc/postgresql-common/createcluster.d/astrapbx-no-main.conf
      echo "create_main_cluster = false" > "$PG_DROPIN"
    fi
    apt-get install -y -qq --no-install-recommends "${PKGS[@]}" >/dev/null
    [[ -n "$PG_DROPIN" ]] && rm -f "$PG_DROPIN" && state "INSTALLED_POSTGRESQL_PKG=1"
    ;;
  rhel|almalinux|rocky)
    RPKGS=(ffmpeg-free espeak-ng msmtp openssl curl ca-certificates xz tar util-linux)
    [[ -z "$PG_BINDIR" ]] && RPKGS+=(postgresql-server)
    [[ -z "$AST_BIN" ]] && RPKGS+=(gcc gcc-c++ make pkgconf-pkg-config bzip2 patch python3 libedit-devel jansson-devel libxml2-devel libuuid-devel sqlite-devel openssl-devel libsrtp-devel libpq-devel libcurl-devel speex-devel speexdsp-devel libogg-devel libvorbis-devel opus-devel ncurses-devel)
    SIM="$(dnf install --assumeno "${RPKGS[@]}" 2>&1 || true)"
    BAD="$(grep -oE '^ (nginx|mysql|mariadb|percona|galera)[^ ]*' <<<"$SIM" || true)"
    [[ -z "$BAD" ]] || die "ces paquets toucheraient nginx ou MySQL/MariaDB, installation arrêtée : $BAD"
    dnf install -y -q --setopt=install_weak_deps=False "${RPKGS[@]}" || die "paquets manquants (EPEL et CRB doivent être activés)"
    ;;
  *) die "installation native non prise en charge sur $OS_NAME (Debian/Ubuntu ou RHEL/Alma/Rocky 9)" ;;
esac
if [[ -z "$PG_BINDIR" ]]; then PG_BINDIR="$(find_pg_bindir)"; [[ -n "$PG_BINDIR" ]] || die "binaires PostgreSQL introuvables après installation"; fi
check pkgs ok "Paquets système" "${#PKGS[@]} paquets, sans nginx ni MySQL/MariaDB"

# =============================================================================
# 4. Utilisateur, dossiers, secrets, certificats
# =============================================================================
step "Préparation de $DIR"
if ! id "$NATIVE_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$DIR" --no-create-home --shell /usr/sbin/nologin --user-group "$NATIVE_USER"
  state "CREATED_USER=$NATIVE_USER"
  say "  Utilisateur système $NATIVE_USER créé"
fi
umask 027
mkdir -p "$DIR"/{src,etc,run,build,data/postgres,data/console,asterisk/etc/astrapbx,asterisk/keys,asterisk/var,asterisk/lib,asterisk/sounds,asterisk/moh,asterisk/spool/monitor,logs/asterisk,certs,secrets,backups,nginx/acme,.cache}
chmod 751 "$DIR"; chmod 755 "$DIR/nginx" "$DIR/nginx/acme"
if [[ "$SRC" != "$DIR/src" ]]; then
  rm -rf "$DIR/src.new"; mkdir -p "$DIR/src.new"
  tar -C "$SRC" --exclude=node_modules --exclude=.git --exclude='*/dist' --exclude='apps/api/data' --exclude='apps/api/.env' -cf - . | tar -C "$DIR/src.new" -xf -
  rm -rf "$DIR/src.old"; [[ -d "$DIR/src" ]] && mv "$DIR/src" "$DIR/src.old"; mv "$DIR/src.new" "$DIR/src"; rm -rf "$DIR/src.old"
fi
chown -R root:"$NATIVE_USER" "$DIR/src"; chmod -R g+rX,o-rwx "$DIR/src"
chmod 755 "$DIR/src/deploy/native/run.sh" "$DIR/src/deploy/bin/astrapbx" "$DIR/src/deploy/uninstall.sh"

rand() { openssl rand -hex "${1:-24}"; }
if [[ -f "$DIR/.env" ]]; then set -a; . "$DIR/.env"; set +a; fi
cat > "$DIR/.env" <<EOF
# AstraPBX (installation native) : généré par install.sh le $(date '+%d/%m/%Y %H:%M'). Les secrets sont conservés lors des mises à jour.
DEPLOY_MODE=native
ASTRAPBX_VERSION=$AP_VERSION
ASTRAPBX_DIR=$DIR
ASTRAPBX_USER=$NATIVE_USER
ASTERISK_VERSION=$ASTERISK_VERSION
TZ=$(timedatectl show -p Timezone --value 2>/dev/null || echo Europe/Paris)
PUBLIC_HOST=$PUBLIC_HOST
PUBLIC_URL=https://$PUBLIC_HOST$( [[ $HTTPS_PORT != 443 ]] && echo ":$HTTPS_PORT" || true)
HTTPS_PORT=$HTTPS_PORT
HTTP_PORT=$HTTP_PORT
API_PORT=$API_PORT
SIP_PORT=$SIP_PORT
SIP_TLS_PORT=$SIP_TLS_PORT
RTP_START=$RTP_START
RTP_END=$RTP_END
PG_PORT=$PG_PORT
AMI_PORT=$AMI_PORT
ARI_PORT=$ARI_PORT
PG_BINDIR=$PG_BINDIR
NODE_DIR=@NODE_DIR@
ASTERISK_BIN=@ASTERISK_BIN@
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
set_env() { sed -i "s#^$1=.*#$1=$2#" "$DIR/.env"; }
chown root:"$NATIVE_USER" "$DIR/.env"; chmod 640 "$DIR/.env"
set -a; . "$DIR/.env"; set +a
say "  Secrets dans $DIR/.env (root et $NATIVE_USER uniquement)"

if [[ -n "$CERT" && -n "$KEY" ]]; then
  install -m 644 "$CERT" "$DIR/certs/fullchain.pem"; install -m 640 "$KEY" "$DIR/certs/privkey.pem"; say "  Certificat fourni installé"
elif [[ ! -f "$DIR/certs/fullchain.pem" ]]; then
  openssl req -x509 -newkey rsa:3072 -sha256 -days 825 -nodes -subj "/CN=$PUBLIC_HOST/O=AstraPBX" \
    -addext "subjectAltName=DNS:$PUBLIC_HOST$(hostname -I 2>/dev/null | awk '{for(i=1;i<=NF;i++) printf ",IP:%s",$i}')" \
    -keyout "$DIR/certs/privkey.pem" -out "$DIR/certs/fullchain.pem" 2>/dev/null
  say "  Certificat auto-signé créé (remplaçable : $DIR/certs/fullchain.pem et privkey.pem)"
fi
chmod 755 "$DIR/certs"; chmod 644 "$DIR/certs/fullchain.pem"; chown root:"$NATIVE_USER" "$DIR/certs/privkey.pem"; chmod 640 "$DIR/certs/privkey.pem"
install -m 644 "$DIR/certs/fullchain.pem" "$DIR/asterisk/keys/astrapbx.crt"
install -m 640 -g "$NATIVE_USER" "$DIR/certs/privkey.pem" "$DIR/asterisk/keys/astrapbx.key"

# =============================================================================
# 5. Node.js (système si ≥ 22, sinon distribution officielle dans $DIR/node)
# =============================================================================
step "Node.js"
if [[ -n "$NODE_SYS" ]]; then NODE_DIR="$(dirname "$NODE_SYS")"; say "  Node.js système : $("$NODE_SYS" -v)"
else
  case "$ARCH" in x86_64) NARCH=x64 ;; aarch64) NARCH=arm64 ;; *) die "architecture $ARCH non prise en charge par Node.js" ;; esac
  base="https://nodejs.org/dist/latest-v22.x"
  SUMS="$(curl -fsSL "$base/SHASUMS256.txt")" || die "téléchargement de Node.js impossible ($base)"
  file="$(awk -v a="linux-$NARCH.tar.xz" '$2 ~ a"$" {print $2}' <<<"$SUMS" | head -1)"
  [[ -n "$file" ]] || die "archive Node.js introuvable pour $NARCH"
  if [[ ! -x "$DIR/node/bin/node" || "$("$DIR/node/bin/node" -v 2>/dev/null)" != "$(sed -E 's/node-(v[0-9.]+)-.*/\1/' <<<"$file")" ]]; then
    curl -fsSL "$base/$file" -o "$DIR/build/$file"
    (cd "$DIR/build" && grep " $file\$" <<<"$SUMS" | sha256sum -c --quiet -) || die "somme de contrôle Node.js invalide"
    rm -rf "$DIR/node.new"; mkdir -p "$DIR/node.new"; tar -xJf "$DIR/build/$file" -C "$DIR/node.new" --strip-components=1
    rm -rf "$DIR/node"; mv "$DIR/node.new" "$DIR/node"; rm -f "$DIR/build/$file"
  fi
  chmod -R go+rX "$DIR/node"
  NODE_DIR="$DIR/node/bin"; say "  Node.js $("$NODE_DIR/node" -v) installé dans $DIR/node"
fi
set_env NODE_DIR "$NODE_DIR"
export PATH="$NODE_DIR:$PG_BINDIR:$PATH"

# =============================================================================
# 6. Construction de la console
# =============================================================================
step "Construction de la console"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_HOME="$DIR/.cache/corepack" XDG_CACHE_HOME="$DIR/.cache" npm_config_store_dir="$DIR/.cache/pnpm-store" CI=1
PNPM=("$NODE_DIR/corepack" pnpm)
[[ -x "$NODE_DIR/corepack" ]] || PNPM=(npx -y "pnpm@$(sed -nE 's/.*"packageManager": *"pnpm@([^"]+)".*/\1/p' "$DIR/src/package.json")")
# (chaîne &&, car « set -e » est sans effet dans une commande suivie de ||)
BUILD_LOG="$DIR/logs/console-build.log"
( cd "$DIR/src" \
  && "${PNPM[@]}" install --frozen-lockfile \
  && "${PNPM[@]}" --filter @astrapbx/api exec prisma generate \
  && "${PNPM[@]}" --filter @astrapbx/web build \
  && "${PNPM[@]}" --filter @astrapbx/api build \
  && rm -rf "$DIR/app.new" \
  && "${PNPM[@]}" --filter @astrapbx/api deploy --legacy --prod "$DIR/app.new" \
  && cp -r apps/api/dist apps/api/prisma "$DIR/app.new/" && cp -r apps/web/dist "$DIR/app.new/web" \
  && cd "$DIR/app.new" && ./node_modules/.bin/prisma generate --schema prisma/schema.prisma ) >"$BUILD_LOG" 2>&1 \
  || die "construction de la console impossible (journal : $BUILD_LOG)"
rm -rf "$DIR/app.old"; [[ -d "$DIR/app" ]] && mv "$DIR/app" "$DIR/app.old"; mv "$DIR/app.new" "$DIR/app"; rm -rf "$DIR/app.old" "$DIR/src/node_modules"
chown -R root:"$NATIVE_USER" "$DIR/app"; chmod -R g+rX,o-rwx "$DIR/app"
check build ok "Console construite" "$DIR/app"

# =============================================================================
# 7. Asterisk
# =============================================================================
if [[ -n "$AST_BIN" ]]; then
  step "Asterisk existant utilisé comme moteur : $AST_BIN"
  say "  Il est lancé comme instance séparée avec sa propre configuration ($DIR/asterisk/etc) ; /etc/asterisk n'est pas lu."
else
  if [[ -x "$AST_PREFIX/sbin/asterisk" && $AST_REBUILD -eq 0 && "$(cat "$AST_PREFIX/.astrapbx-source" 2>/dev/null)" == "$ASTERISK_VERSION" ]]; then
    step "Asterisk déjà compilé ($("$AST_PREFIX/sbin/asterisk" -V)), conservé (--rebuild-asterisk pour recompiler)"
  else
    step "Compilation d'Asterisk $ASTERISK_VERSION dans $AST_PREFIX (10 à 30 minutes)"
    rm -rf "$DIR/build/asterisk"; mkdir -p "$DIR/build/asterisk"
    if [[ -n "$AST_TARBALL" ]]; then cp "$AST_TARBALL" "$DIR/build/asterisk.tar.gz"
    else curl -fsSL "https://downloads.asterisk.org/pub/telephony/asterisk/asterisk-${ASTERISK_VERSION}.tar.gz" -o "$DIR/build/asterisk.tar.gz" || die "téléchargement des sources Asterisk impossible (option --asterisk-tarball pour une archive locale)"; fi
    tar -xzf "$DIR/build/asterisk.tar.gz" -C "$DIR/build/asterisk" --strip-components=1
    ( cd "$DIR/build/asterisk" \
      && ./configure --prefix="$AST_PREFIX" --sysconfdir="$AST_PREFIX/etc" --localstatedir="$AST_PREFIX/var" \
        --with-pjproject-bundled --with-jansson-bundled=no --without-mysqlclient \
      && make menuselect.makeopts \
      && { menuselect/menuselect --disable BUILD_NATIVE \
        --enable res_config_pgsql --enable cdr_pgsql --enable cel_pgsql \
        --disable res_config_mysql --disable cdr_mysql --disable app_mysql \
        --disable chan_iax2 --disable chan_mgcp --disable chan_skinny --disable chan_unistim \
        --enable CORE-SOUNDS-FR-WAV --enable CORE-SOUNDS-FR-G722 --enable CORE-SOUNDS-FR-SLN16 \
        --enable EXTRA-SOUNDS-FR-WAV --enable EXTRA-SOUNDS-FR-G722 --enable MOH-OPSOUND-WAV --enable MOH-OPSOUND-G722 \
        --disable CORE-SOUNDS-EN-GSM menuselect.makeopts || true; } \
      && make -j"$CPUS" \
      && make install ) >"$DIR/logs/asterisk-build.log" 2>&1 \
      || die "compilation d'Asterisk impossible (journal : $DIR/logs/asterisk-build.log)"
    echo "$ASTERISK_VERSION" > "$AST_PREFIX/.astrapbx-source"
    rm -rf "$DIR/build/asterisk" "$DIR/build/asterisk.tar.gz"
  fi
  AST_BIN="$AST_PREFIX/sbin/asterisk"
fi
set_env ASTERISK_BIN "$AST_BIN"
AST_INFO="$(asterisk_layout "$AST_BIN")" || die "modules Asterisk introuvables pour $AST_BIN"
AST_MODDIR="${AST_INFO%%|*}"; AST_BASEDATA="${AST_INFO#*|}"
for m in res_config_pgsql res_pjsip cdr_pgsql; do [[ -f "$AST_MODDIR/$m.so" ]] || check "mod_$m" warn "Module Asterisk $m" "absent de $AST_MODDIR"; done
check asterisk_bin ok "Moteur Asterisk" "$("$AST_BIN" -V 2>/dev/null) · modules $AST_MODDIR"

# Dossier de données propre à l'instance : sons et fichiers de base en lien symbolique, sons AstraPBX à part
DATA="$DIR/asterisk/var"
mkdir -p "$DATA/sounds" "$DATA/moh" "$DATA/agi-bin"
# Les liens existants sont refaits à chaque mise à jour ; le premier dossier qui fournit une entrée l'emporte
find "$DATA" -maxdepth 2 -type l ! -name astrapbx -delete
IFS=':' read -r -a BASES <<<"$AST_BASEDATA"
for base in "${BASES[@]}"; do
  for e in "$base"/*; do
    [[ -e "$e" ]] || continue
    n="$(basename "$e")"; case "$n" in sounds|moh|astdb*|keys|agi-bin) continue ;; esac
    [[ -e "$DATA/$n" || -L "$DATA/$n" ]] || ln -s "$e" "$DATA/$n"
  done
  for sub in sounds moh; do
    for e in "$base/$sub"/*; do
      [[ -e "$e" && "$(basename "$e")" != astrapbx ]] || continue
      [[ -e "$DATA/$sub/$(basename "$e")" || -L "$DATA/$sub/$(basename "$e")" ]] || ln -s "$e" "$DATA/$sub/$(basename "$e")"
    done
  done
done
ln -sfn "$DIR/asterisk/sounds" "$DATA/sounds/astrapbx"
ln -sfn "$DIR/asterisk/moh" "$DATA/moh/astrapbx"
[[ -d "$DATA/sounds/fr" ]] || check sounds_fr warn "Sons français d'Asterisk" "absents (paquet asterisk-core-sounds-fr, ou Asterisk compilé par AstraPBX) : invites en anglais"

# Configuration : modèles communs avec le mode Docker, valeurs propres au mode natif
step "Configuration d'Asterisk ($DIR/asterisk/etc)"
DB_HOST=127.0.0.1 DB_PORT="$PG_PORT" DB_NAME=astrapbx DB_USER=astrapbx AMI_BIND=127.0.0.1 HTTP_BIND=127.0.0.1 ASTRAPBX_SUBNET=127.0.0.1/32
export DB_HOST DB_PORT DB_NAME DB_USER AMI_BIND HTTP_BIND ASTRAPBX_SUBNET
render() { # remplace uniquement les variables connues, comme envsubst "$VARS"
  local f="$1" c v
  c="$(<"$f")"
  for v in DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD AMI_PORT AMI_BIND AMI_SECRET ARI_PORT ARI_PASSWORD HTTP_BIND ASTRAPBX_SUBNET SMTP_FROM; do
    c="${c//"\${$v}"/${!v}}"
  done
  printf '%s\n' "$c"
}
for f in "$DIR/src/deploy/asterisk/etc/"*.conf; do
  n="$(basename "$f")"; [[ $n == asterisk.conf ]] && continue
  render "$f" > "$DIR/asterisk/etc/$n"
done
if [[ -n "$SMTP_HOST" ]]; then
  MAILCMD="/usr/bin/msmtp -C $DIR/etc/msmtprc -t"
  cat > "$DIR/etc/msmtprc" <<EOM
defaults
auth $( [[ -n "$SMTP_USER" ]] && echo on || echo off )
tls on
tls_starttls $( [[ "$SMTP_PORT" == 465 ]] && echo off || echo on )
tls_trust_file /etc/ssl/certs/ca-certificates.crt
account default
host $SMTP_HOST
port $SMTP_PORT
from $SMTP_FROM
$( [[ -n "$SMTP_USER" ]] && printf 'user %s\npassword %s\n' "$SMTP_USER" "$SMTP_PASSWORD" )
EOM
  chown "$NATIVE_USER": "$DIR/etc/msmtprc"; chmod 600 "$DIR/etc/msmtprc"
  sed -i "s#^mailcmd = .*#mailcmd = $MAILCMD#" "$DIR/asterisk/etc/voicemail.conf"
fi
cat > "$DIR/asterisk/etc/asterisk.conf" <<EOF
; AstraPBX (installation native) : instance Asterisk indépendante, lancée avec « asterisk -C $DIR/asterisk/etc/asterisk.conf ».
[directories]
astetcdir => $DIR/asterisk/etc
astmoddir => $AST_MODDIR
astvarlibdir => $DATA
astdbdir => $DIR/asterisk/lib
astkeydir => $DATA
astdatadir => $DATA
astagidir => $DATA/agi-bin
astspooldir => $DIR/asterisk/spool
astrundir => $DIR/run/asterisk
astlogdir => $DIR/logs/asterisk
astsbindir => $(dirname "$AST_BIN")

[options]
defaultlanguage = fr
documentation_language = fr_FR
EOF
for f in extensions queues voicemail musiconhold features res_parking confbridge pjsip rtp; do
  [[ -f "$DIR/asterisk/etc/astrapbx/$f.conf" ]] || printf '; En attente de la première application de la configuration AstraPBX\n' > "$DIR/asterisk/etc/astrapbx/$f.conf"
done
mkdir -p "$DIR/run/asterisk"

# Variables de la console
cat > "$DIR/etc/api.env" <<EOF
# Console AstraPBX (installation native), lu par run.sh api
NODE_ENV=production
HOST=127.0.0.1
PORT=$API_PORT
DATABASE_URL=postgresql://astrapbx:$DB_PASSWORD@127.0.0.1:$PG_PORT/astrapbx
COOKIE_SECURE=true
TRUST_PROXY=loopback
ASTERISK_MODE=ami
AMI_HOST=127.0.0.1
AMI_PORT=$AMI_PORT
AMI_USER=astrapbx
ARI_URL=http://127.0.0.1:$ARI_PORT
ARI_USER=astrapbx
WEB_DIST=$DIR/app/web
DATA_DIR=$DIR/data/console
ASTERISK_CONF_DIR=$DIR/asterisk/etc
SPOOL_DIR=$DIR/asterisk/spool
SOUNDS_DIR=$DIR/asterisk/sounds
MOH_DIR=$DIR/asterisk/moh
ASTERISK_KEYS_DIR=$DIR/asterisk/keys
INSTALL_DIR=$DIR
FCM_CREDENTIALS=$DIR/secrets/firebase.json
TTS_COMMAND="espeak-ng -v fr -s 150 -w {out} {text}"
LOG_LEVEL=info
EOF
chown root:"$NATIVE_USER" "$DIR/etc/api.env"; chmod 640 "$DIR/etc/api.env"

# =============================================================================
# 8. PostgreSQL dédié (aucun cluster système n'est créé ni modifié)
# =============================================================================
step "PostgreSQL dédié ($("$PG_BINDIR/postgres" -V | awk '{print $3}'), 127.0.0.1:$PG_PORT)"
chown -R "$NATIVE_USER": "$DIR"/{run,data,asterisk,logs,backups,secrets,etc,build,.cache}
chown root:"$NATIVE_USER" "$DIR/.env" "$DIR/etc/api.env" "$DIR/asterisk/keys/astrapbx.key"
chmod 700 "$DIR/data/postgres"
if [[ ! -f "$DIR/data/postgres/PG_VERSION" ]]; then
  pw="$(mktemp)"; printf '%s\n' "$DB_PASSWORD" > "$pw"; chown "$NATIVE_USER" "$pw"
  as_astrapbx "$PG_BINDIR/initdb" -D "$DIR/data/postgres" -U astrapbx --pwfile="$pw" --auth=scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null 2>&1 \
    || as_astrapbx "$PG_BINDIR/initdb" -D "$DIR/data/postgres" -U astrapbx --pwfile="$pw" --auth=scram-sha-256 -E UTF8 --locale=C >/dev/null
  rm -f "$pw"
  NEW_CLUSTER=1
else NEW_CLUSTER=0; fi
cat > "$DIR/data/postgres/astrapbx.conf" <<EOF
# Réglages AstraPBX (régénérés par install.sh)
listen_addresses = '127.0.0.1'
port = $PG_PORT
unix_socket_directories = '$DIR/run'
logging_collector = off
EOF
grep -q "^include_if_exists = 'astrapbx.conf'" "$DIR/data/postgres/postgresql.conf" || echo "include_if_exists = 'astrapbx.conf'" >> "$DIR/data/postgres/postgresql.conf"
chown "$NATIVE_USER": "$DIR/data/postgres/astrapbx.conf"

# =============================================================================
# 9. Services (systemd, ou processus suivis par run.sh sans systemd)
# =============================================================================
step "Services"
UNITS=(astrapbx-postgres.service astrapbx-asterisk.service astrapbx-api.service astrapbx.target)
if [[ $HAVE_SYSTEMD -eq 1 ]]; then
  for u in "${UNITS[@]}"; do sed -e "s#@DIR@#$DIR#g" -e "s#@USER@#$NATIVE_USER#g" "$DIR/src/deploy/native/systemd/$u" > "/etc/systemd/system/$u"; done
  systemctl daemon-reload
  systemctl enable astrapbx.target "${UNITS[@]:0:3}" >/dev/null 2>&1
  systemctl restart astrapbx-postgres.service
  state "SYSTEMD_UNITS=${UNITS[*]}"
else
  say "  ${Y}systemd absent : services lancés par $DIR/src/deploy/native/run.sh (à relancer après un redémarrage : astrapbx start)${N}"
  "$DIR/src/deploy/native/run.sh" stop >/dev/null 2>&1 || true
  "$DIR/src/deploy/native/run.sh" start postgres
fi
for _ in $(seq 1 30); do "$PG_BINDIR/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT" && break; sleep 1; done
"$PG_BINDIR/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT" || die "PostgreSQL ne répond pas (journal : $DIR/logs/postgres.log ou journalctl -u astrapbx-postgres)"
if [[ $NEW_CLUSTER -eq 1 ]]; then PGPASSWORD="$DB_PASSWORD" "$PG_BINDIR/createdb" -h 127.0.0.1 -p "$PG_PORT" -U astrapbx -O astrapbx astrapbx; fi
check postgres_up ok "PostgreSQL dédié démarré" "127.0.0.1:$PG_PORT"

if [[ $HAVE_SYSTEMD -eq 1 ]]; then systemctl restart astrapbx-asterisk.service astrapbx-api.service; systemctl start astrapbx.target
else "$DIR/src/deploy/native/run.sh" stop api asterisk >/dev/null 2>&1 || true; "$DIR/src/deploy/native/run.sh" start asterisk api; fi

: > "$DIR/install-report.json"; chmod 644 "$DIR/install-report.json"
say "  Attente de la console…"
api_ok=0; for _ in $(seq 1 60); do curl -fsS -m 3 "http://127.0.0.1:$API_PORT/healthz" >/dev/null 2>&1 && { api_ok=1; break; }; sleep 3; done
[[ $api_ok -eq 1 ]] && check api ok "Console démarrée" "127.0.0.1:$API_PORT" || check api warn "Console démarrée" "pas de réponse après 3 minutes (astrapbx logs api)"
AST_CLI=("$AST_BIN" -C "$DIR/asterisk/etc/asterisk.conf")
ast_ok=0; for _ in $(seq 1 20); do as_astrapbx "${AST_CLI[@]}" -rx "core show uptime" >/dev/null 2>&1 && { ast_ok=1; break; }; sleep 2; done
[[ $ast_ok -eq 1 ]] && check asterisk_up ok "Asterisk démarré" "$("$AST_BIN" -V 2>/dev/null)" || check asterisk_up warn "Asterisk démarré" "pas de réponse (astrapbx logs asterisk)"

# =============================================================================
# 10. Vhost nginx fourni (nginx n'est pas modifié)
# =============================================================================
step "Vhost nginx"
VHOST="$DIR/nginx/astrapbx.conf"
sed -e "s#@DIR@#$DIR#g" -e "s#@PUBLIC_HOST@#$PUBLIC_HOST#g" -e "s#@API_PORT@#$API_PORT#g" -e "s#@VHOST@#$VHOST#g" \
    -e "s#@CERT@#$DIR/certs/fullchain.pem#g" -e "s#@KEY@#$DIR/certs/privkey.pem#g" -e "s#@DATE@#$(date '+%d/%m/%Y %H:%M')#g" \
    "$DIR/src/deploy/native/nginx-vhost.conf.template" > "$VHOST"
[[ $HTTPS_PORT != 443 ]] && sed -i -E "s/listen (\[::\]:)?443 ssl;/listen \1$HTTPS_PORT ssl;/" "$VHOST"
[[ $HTTP_PORT != 80 ]] && sed -i -E "s/listen (\[::\]:)?80;/listen \1$HTTP_PORT;/" "$VHOST"
# nginx < 1.25.1 ne connaît pas « http2 on; »
if [[ -n "$NGINX_VER" ]] && ! printf '%s\n%s\n' 1.25.1 "$NGINX_VER" | sort -V -C; then
  sed -i -E -e '/^  http2 on;$/d' -e "s/listen (\[::\]:)?([0-9]+) ssl;/listen \1\2 ssl http2;/" "$VHOST"
fi
[[ -f /proc/net/if_inet6 ]] || sed -i '/listen \[::\]/d' "$VHOST"
chmod 644 "$VHOST"
check vhost ok "Vhost nginx fourni" "$VHOST (à activer par l'administrateur, nginx n'est pas modifié)"

# =============================================================================
# 11. Pare-feu, commande astrapbx, vérifications, état
# =============================================================================
if [[ $FIREWALL -eq 1 ]]; then
  step "Pare-feu : chaîne ASTRAPBX"
  install -m 755 "$DIR/src/deploy/firewall/astrapbx-firewall.sh" /usr/local/sbin/astrapbx-firewall
  if [[ $HAVE_SYSTEMD -eq 1 ]]; then
    sed "s#@DIR@#$DIR#g" "$DIR/src/deploy/firewall/astrapbx-firewall.service" > /etc/systemd/system/astrapbx-firewall.service
    systemctl daemon-reload && systemctl enable --now astrapbx-firewall.service >/dev/null 2>&1
    check fw_chain ok "Chaîne de pare-feu ASTRAPBX" "bannissements SIP synchronisés toutes les 30 s"
  else
    ASTRAPBX_DIR="$DIR" /usr/local/sbin/astrapbx-firewall setup 2>/dev/null && check fw_chain warn "Chaîne de pare-feu ASTRAPBX" "créée ; sans systemd, synchronisation manuelle : astrapbx-firewall sync" || check fw_chain warn "Chaîne de pare-feu ASTRAPBX" "création impossible ici"
  fi
fi
ln -sf "$DIR/src/deploy/bin/astrapbx" /usr/local/bin/astrapbx

FP_NGINX_AFTER="$(fingerprint_of /etc/nginx)"; FP_MYSQL_AFTER="$(fingerprint_of /etc/mysql /etc/my.cnf /etc/my.cnf.d)"; FP_AST_AFTER="$(fingerprint_of /etc/asterisk)"
PKG_STATE_AFTER="$(dpkg-query -W -f '${Package} ${Version}\n' 2>/dev/null | grep -E '^(nginx|mysql|mariadb|default-mysql|percona|galera)' || rpm -qa 2>/dev/null | grep -E '^(nginx|mysql|mariadb|percona|galera)' || true)"
[[ "$FP_NGINX_BEFORE" == "$FP_NGINX_AFTER" ]] && check nginx_untouched ok "Configuration nginx inchangée" "${NGINX_VER:-nginx absent}" || check nginx_untouched fail "Configuration nginx inchangée" "/etc/nginx a changé pendant l'installation"
[[ "$FP_MYSQL_BEFORE" == "$FP_MYSQL_AFTER" ]] && check mysql_untouched ok "Configuration MySQL/MariaDB inchangée" "${MYSQL_DESC:-absent}" || check mysql_untouched fail "Configuration MySQL/MariaDB inchangée" "/etc/mysql a changé pendant l'installation"
[[ "$PKG_STATE_BEFORE" == "$PKG_STATE_AFTER" ]] && check pkgs_untouched ok "Paquets nginx et MySQL/MariaDB inchangés" || check pkgs_untouched fail "Paquets nginx et MySQL/MariaDB inchangés" "la liste a changé"
[[ "$FP_AST_BEFORE" == "$FP_AST_AFTER" ]] || check etc_asterisk warn "/etc/asterisk" "modifié pendant l'installation (pas par AstraPBX)"

{ [[ -f "$DIR/.install-state" ]] && cat "$DIR/.install-state"; [[ -f "$STATE_TMP" ]] && cat "$STATE_TMP"; echo "DEPLOY_MODE=native"; echo "INSTALLED_AT=$(date -Iseconds)"; echo "FIREWALL_UNIT=$FIREWALL"; echo "CLI_LINK=/usr/local/bin/astrapbx"; } | tac | sort -u -t= -k1,1 > "$DIR/.install-state.new"
mv "$DIR/.install-state.new" "$DIR/.install-state"; rm -f "$STATE_TMP"

write_report "$DIR/install-report.json" "installed"
chmod 644 "$DIR/install-report.json"

step "Installation terminée"
URL="https://$PUBLIC_HOST$( [[ $HTTPS_PORT != 443 ]] && echo ":$HTTPS_PORT" || true)"
say "  Console : 127.0.0.1:$API_PORT, à publier par votre nginx avec le vhost fourni :"
say "    ${B}$VHOST${N}"
if [[ -d /etc/nginx/sites-enabled ]]; then say "    sudo ln -s $VHOST /etc/nginx/sites-enabled/astrapbx.conf && sudo nginx -t && sudo systemctl reload nginx"
else say "    sudo ln -s $VHOST /etc/nginx/conf.d/astrapbx.conf && sudo nginx -t && sudo systemctl reload nginx"; fi
say "  Puis ouvrez ${B}$URL${N} : l'assistant crée le compte super-administrateur."
say "  MySQL/MariaDB et nginx n'ont pas été modifiés. Commandes : astrapbx status | logs | restart | backup | diag | uninstall"
say "  Rapport : $DIR/install-report.json · Journal : $LOG"
[[ $OPEN_PORTS -eq 0 && -n "$FW_DESC" ]] && say "  ${Y}Pensez à ouvrir dans votre pare-feu : TCP $HTTPS_PORT (nginx), UDP/TCP $SIP_PORT, TCP $SIP_TLS_PORT, UDP $RTP_START-$RTP_END.${N}"
exit 0
