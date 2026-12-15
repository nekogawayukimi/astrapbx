#!/bin/sh
# Prépare /etc/asterisk à partir des modèles AstraPBX, sans toucher au dossier astrapbx/ généré par la console.
set -eu
VARS='$DB_HOST $DB_PORT $DB_NAME $DB_USER $DB_PASSWORD $AMI_PORT $AMI_BIND $AMI_SECRET $ARI_PORT $ARI_PASSWORD $HTTP_BIND $ASTRAPBX_SUBNET $SMTP_FROM'
for f in /usr/share/astrapbx/etc-templates/*.conf; do
  envsubst "$VARS" < "$f" > "/etc/asterisk/$(basename "$f")"
done
mkdir -p /etc/asterisk/astrapbx
for f in extensions queues voicemail musiconhold features res_parking confbridge pjsip rtp; do
  [ -f "/etc/asterisk/astrapbx/$f.conf" ] || printf '; En attente de la première application de la configuration AstraPBX\n' > "/etc/asterisk/astrapbx/$f.conf"
done
# Transports TLS : certificat partagé avec la console (déposé par install.sh)
if [ ! -f /etc/asterisk/keys/astrapbx.crt ] && [ -f /certs/fullchain.pem ]; then
  cp /certs/fullchain.pem /etc/asterisk/keys/astrapbx.crt && cp /certs/privkey.pem /etc/asterisk/keys/astrapbx.key
fi
# Relais SMTP pour les emails de messagerie vocale
if [ -n "${SMTP_HOST:-}" ]; then
  cat > /etc/msmtprc <<EOM
defaults
auth $( [ -n "${SMTP_USER:-}" ] && echo on || echo off )
tls on
tls_starttls $( [ "${SMTP_PORT:-587}" = 465 ] && echo off || echo on )
account default
host ${SMTP_HOST}
port ${SMTP_PORT:-587}
from ${SMTP_FROM}
$( [ -n "${SMTP_USER:-}" ] && printf 'user %s\npassword %s\n' "$SMTP_USER" "${SMTP_PASSWORD:-}" )
EOM
  chmod 600 /etc/msmtprc && chown asterisk:asterisk /etc/msmtprc
fi
chown -R asterisk:asterisk /etc/asterisk /var/lib/asterisk /var/spool/asterisk /var/log/asterisk /var/run/asterisk 2>/dev/null || true
exec "$@"
