#!/usr/bin/env bash
# Smoke test of a running stack (ADR-088): is the API up, does it reach its
# database, does it refuse a request without sign-in, and, given the web
# address, do the screens and the API answer through nginx over HTTPS.
# Read-only: it signs in as nobody and writes nothing.
#
#   ops/smoke-test.sh                              the API on this server
#   ops/smoke-test.sh --site https://<address>     and the site through nginx
#
# AFRINOV_API_URL is the API as this server reaches it (default
# http://127.0.0.1:4000). EXPECT_ENV is the environment the API must report
# (default production). Exit 0 when every check passes, 1 otherwise.
set -uo pipefail

main() {
  local api="${AFRINOV_API_URL:-http://127.0.0.1:4000}"
  local expect_env="${EXPECT_ENV:-production}"
  local site=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --site) site="${2:-}"; shift ;;
      *) echo "usage: ops/smoke-test.sh [--site https://<address>]" >&2; return 2 ;;
    esac
    shift
  done
  site="${site%/}"

  local failed=0 body code
  pass() { printf 'PASS  %s\n' "$1"; }
  fail() { printf 'FAIL  %s\n' "$1"; failed=$((failed + 1)); }

  # <name> <url> <expected status> [text the body must hold]
  check() {
    local name=$1 url=$2 want=$3 holds=${4:-}
    body=$(curl -sS --max-time 15 -o - -w '\n%{http_code}' "$url" 2>&1) || { fail "$name: no answer from $url"; return; }
    code=${body##*$'\n'}
    body=${body%$'\n'*}
    if [ "$code" != "$want" ]; then fail "$name: $url answered $code, expected $want"; return; fi
    if [ -n "$holds" ] && [[ "$body" != *"$holds"* ]]; then fail "$name: $url answered $code without $holds"; return; fi
    pass "$name"
  }

  check 'API alive' "$api/health" 200 '"status":"ok"'
  check 'API reaches its database' "$api/health/ready" 200 '"status":"ready"'
  check 'API ready under /api/v1' "$api/api/v1/health/ready" 200 '"status":"ready"'
  check "API runs as $expect_env" "$api/" 200 "\"environment\":\"$expect_env\""
  check 'API refuses a request without sign-in' "$api/api/v1/materials" 401

  if [ -n "$site" ]; then
    check 'Screens served' "$site/" 200 '<div id="root">'
    check 'API through nginx' "$site/api/v1/health/ready" 200 '"status":"ready"'
    check 'API through nginx refuses without sign-in' "$site/api/v1/materials" 401
    local headers
    # The API's own header (helmet), as it reaches the browser through nginx.
    headers=$(curl -sS --max-time 15 -D - -o /dev/null "$site/api/v1/health" 2>&1 || true)
    if grep -qi '^strict-transport-security:' <<<"$headers"; then pass 'API asks browsers for HTTPS only (HSTS)'; else fail 'API asks browsers for HTTPS only (HSTS): no Strict-Transport-Security header through nginx'; fi
    if [[ "$site" == https://* ]]; then
      code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "http://${site#https://}/" 2>/dev/null || true)
      case "$code" in 301|302|307|308) pass 'Plain HTTP is sent to HTTPS' ;; *) fail "Plain HTTP is sent to HTTPS: answered $code" ;; esac
    fi
  fi

  if [ "$failed" -gt 0 ]; then
    printf '\n%s check(s) failed.\n' "$failed"
    return 1
  fi
  printf '\nEvery check passed.\n'
}

main "$@"
