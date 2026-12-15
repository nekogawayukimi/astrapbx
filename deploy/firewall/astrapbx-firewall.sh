#!/usr/bin/env bash
# AstraPBX : chaîne de pare-feu dédiée ASTRAPBX (iptables / ip6tables, compatibles nftables).
# Les règles existantes ne sont jamais modifiées : on ajoute seulement un saut vers ASTRAPBX en tête de INPUT et DOCKER-USER.
#   astrapbx-firewall setup | sync | loop | teardown | status
set -euo pipefail
DIR="${ASTRAPBX_DIR:-/opt/astrapbx}"
[[ -f "$DIR/.env" ]] && { set -a; . "$DIR/.env"; set +a; }
CHAIN=ASTRAPBX
TOOLS=(iptables); command -v ip6tables >/dev/null 2>&1 && TOOLS+=(ip6tables)

jump() { local t="$1" parent="$2"; "$t" -w -S "$parent" >/dev/null 2>&1 || return 0; "$t" -w -C "$parent" -j "$CHAIN" 2>/dev/null || "$t" -w -I "$parent" 1 -j "$CHAIN"; }
setup() {
  for t in "${TOOLS[@]}"; do
    "$t" -w -N "$CHAIN" 2>/dev/null || true
    "$t" -w -N "$CHAIN-BANS" 2>/dev/null || true
    "$t" -w -F "$CHAIN"
    "$t" -w -A "$CHAIN" -j "$CHAIN-BANS"
    if [[ "${OPEN_PORTS:-0}" == 1 ]]; then
      "$t" -w -A "$CHAIN" -p tcp -m multiport --dports "${HTTPS_PORT},${HTTP_PORT},${SIP_PORT},${SIP_TLS_PORT}" -j ACCEPT
      "$t" -w -A "$CHAIN" -p udp --dport "${SIP_PORT}" -j ACCEPT
      "$t" -w -A "$CHAIN" -p udp --dport "${RTP_START}:${RTP_END}" -j ACCEPT
    fi
    "$t" -w -A "$CHAIN" -j RETURN
    jump "$t" INPUT; jump "$t" DOCKER-USER
  done
}
sync() {
  local bans
  local q="select ip from firewall_bans where expires_at is null or expires_at > now()"
  if [[ "${DEPLOY_MODE:-docker}" == native ]]; then
    bans="$(PGPASSWORD="$DB_PASSWORD" "${PG_BINDIR:-/usr/bin}/psql" -h 127.0.0.1 -p "$PG_PORT" -U astrapbx -d astrapbx -Atc "$q" 2>/dev/null)" || return 0
  else
    bans="$(docker exec astrapbx-postgres psql -U astrapbx -d astrapbx -Atc "$q" 2>/dev/null)" || return 0
  fi
  for t in "${TOOLS[@]}"; do
    "$t" -w -N "$CHAIN-BANS" 2>/dev/null || true
    "$t" -w -F "$CHAIN-BANS"
    while read -r ip; do
      [[ -z "$ip" ]] && continue
      if [[ "$ip" == *:* ]]; then [[ "$t" == ip6tables ]] || continue; else [[ "$t" == iptables ]] || continue; fi
      "$t" -w -A "$CHAIN-BANS" -s "$ip" -j DROP
    done <<<"$bans"
  done
}
teardown() {
  for t in "${TOOLS[@]}"; do
    for parent in INPUT DOCKER-USER; do while "$t" -w -D "$parent" -j "$CHAIN" 2>/dev/null; do :; done; done
    for c in "$CHAIN" "$CHAIN-BANS"; do "$t" -w -F "$c" 2>/dev/null || true; "$t" -w -X "$c" 2>/dev/null || true; done
  done
}
case "${1:-status}" in
  setup) setup ;;
  sync) sync ;;
  loop) setup; while true; do sync; sleep 30; jump iptables INPUT; jump iptables DOCKER-USER; done ;;
  teardown) teardown ;;
  status) for t in "${TOOLS[@]}"; do echo "== $t"; "$t" -w -S "$CHAIN" 2>/dev/null || echo "chaîne absente"; "$t" -w -S "$CHAIN-BANS" 2>/dev/null | grep -c DROP | sed 's/^/adresses bannies : /'; done ;;
  *) echo "usage : $0 setup|sync|loop|teardown|status" >&2; exit 2 ;;
esac
