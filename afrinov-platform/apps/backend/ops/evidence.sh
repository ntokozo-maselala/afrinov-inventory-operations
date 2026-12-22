#!/usr/bin/env bash
# A record of this server for OPS-01 (ADR-088): what is installed, how it is
# set up and how it is doing, as Markdown to paste into
# docs/engineering/VERIFICATION_EVIDENCE.md. From apps/backend:
#
#   ops/evidence.sh [--site https://<address>] > evidence-<date>.md
#
# Read-only. It prints no secret, no address an alert goes to and no
# person's details: whether a setting is given, counts, states and times.
# Read the record before it is committed: the repository is public.
set -uo pipefail

main() {
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
  local site_args=()
  case "$#:${1:-}" in
    0:) ;;
    2:--site) [[ "$2" == https://?* ]] || die "--site takes the site's HTTPS address: --site https://<address>"
      site_args=(--site "$2") ;;
    *) die "usage: ops/evidence.sh [--site https://<address>]" ;;
  esac
  cd "$BACKEND_DIR" || exit 1

  given() { if [ -n "$(env_value "$1")" ]; then echo yes; else echo no; fi; }
  os_name() {
    # shellcheck disable=SC1091 # the server's own file, read where it runs
    (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -s
  }
  local recipients alerts given_count=0 k
  recipients=$(env_value ALERT_TO | tr ',' '\n' | grep -c '@' || true)
  for k in ALERT_GRAPH_TENANT_ID ALERT_GRAPH_CLIENT_ID ALERT_GRAPH_CLIENT_SECRET ALERT_FROM ALERT_TO; do
    [ -z "$(env_value "$k")" ] || given_count=$((given_count + 1))
  done
  case "$given_count" in
    5) alerts="yes, to $recipients address(es)" ;;
    0) alerts="no: logged only" ;;
    *) alerts="NO: $given_count of the 5 settings given, so the API refuses to start" ;;
  esac

  echo "### Server record, $(now_utc)"
  echo
  echo "| What | Value |"
  echo "|---|---|"
  echo "| Version installed | $(git describe --tags --always 2>/dev/null) ($(git rev-parse --short HEAD 2>/dev/null)) |"
  echo "| Checkout clean (nothing changed or added) | $(checkout_clean && echo yes || echo NO) |"
  echo "| Operating system | $(os_name) |"
  echo "| CPUs, memory | $(nproc 2>/dev/null || echo ?) CPUs, $(free -g 2>/dev/null | awk '/^Mem:/ {print $2 " GB"}') |"
  echo "| Docker, Compose | $(docker version --format '{{.Server.Version}}' 2>/dev/null), $(docker compose version --short 2>/dev/null) |"
  echo "| Production Compose files in use | $(case "${COMPOSE_FILE-$(env_value COMPOSE_FILE)}" in *docker-compose.prod.yml*) echo yes ;; *) echo NO ;; esac) |"
  echo "| TRUST_PROXY given | $(given TRUST_PROXY) |"
  echo "| Backups copied off site (BACKUP_REMOTE given) | $(given BACKUP_REMOTE) |"
  echo "| Alerts emailed (the three ALERT_GRAPH_*, ALERT_FROM and ALERT_TO given) | $alerts |"
  echo "| Database migrations applied | $(db_psql 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL' 2>/dev/null || echo 'could not read') |"
  echo "| Newest migration | $(db_psql 'SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC NULLS LAST LIMIT 1' 2>/dev/null || echo 'could not read') |"
  echo "| Balances below zero | $(below_zero_count 2>/dev/null || echo 'could not read') |"
  echo
  echo "**Containers** (\`docker compose ps\`):"
  echo
  echo '```'
  docker compose ps --format 'table {{.Service}}\t{{.State}}\t{{.Status}}\t{{.Ports}}' 2>&1
  echo '```'
  echo
  echo "**Listening on the network** (only nginx, on 80 and 443, should face it; the API and the database on 127.0.0.1):"
  echo
  echo '```'
  (ss -ltnH 2>/dev/null || netstat -ltn 2>/dev/null) | awk '{print $4}' | grep -E ':(80|443|4000|5432)$' | sort -u
  echo '```'
  echo
  echo "**Backups and restore tests, newest first** (\`backup_runs\`):"
  echo
  echo '```'
  db_psql "SELECT to_char(finished_at, 'YYYY-MM-DD HH24:MI') || ' UTC  ' || rpad(kind, 13) || rpad(status, 7) || CASE WHEN offsite THEN 'off site' ELSE 'this server' END || '  ' || coalesce(file_name, '') FROM backup_runs ORDER BY finished_at DESC LIMIT 8" 2>&1
  echo '```'
  echo
  echo "**Daily stock check, newest** (\`stock_reconciliation_runs\`):"
  echo
  echo '```'
  db_psql "SELECT to_char(finished_at, 'YYYY-MM-DD HH24:MI') || ' UTC  ' || status || '  ' || problem_count || ' problem(s)' FROM stock_reconciliation_runs ORDER BY finished_at DESC LIMIT 3" 2>&1
  echo '```'
  echo
  echo "**Alerts open now** (\`npm run alerts -- --check\`: the database, backups, restore tests and the stock check; server errors, slow pages and stock-floor refusals are counted inside the running API and alerted from there):"
  echo
  echo '```'
  (cd "$BACKEND_DIR" && npm run -s alerts -- --check 2>&1)
  echo '```'
  echo
  echo "**Smoke test** (\`ops/smoke-test.sh ${site_args[*]}\`):"
  echo
  echo '```'
  AFRINOV_API_URL="$(api_url)" "$OPS_DIR/smoke-test.sh" "${site_args[@]}" 2>&1
  echo '```'
  echo
  echo "**Releases on this server** (\`ops/release-history.log\`, newest last):"
  echo
  echo '```'
  tail -n 5 "$HISTORY_FILE" 2>/dev/null || echo "none recorded"
  echo '```'
}

main "$@"
