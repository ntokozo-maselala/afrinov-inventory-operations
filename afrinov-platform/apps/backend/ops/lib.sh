#!/usr/bin/env bash
# Shared by deploy.sh, rollback.sh and evidence.sh (ADR-088). Sourced, not run.
# Everything runs from apps/backend on the server, where `docker compose`
# uses the production files through COMPOSE_FILE in .env.

# Read by the scripts that source this file.
# shellcheck disable=SC2034
OPS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$OPS_DIR/.." && pwd)"
PLATFORM_DIR="$(cd "$BACKEND_DIR/../.." && pwd)"
# Where the last release is noted for rollback.sh, and every release logged.
# Both are git-ignored; neither holds a secret.
STATE_FILE="$OPS_DIR/.last-release"
HISTORY_FILE="$OPS_DIR/release-history.log"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
now_utc() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# A value from .env, never printed by these scripts unless it is harmless.
env_value() { # <KEY>
  [ -f "$BACKEND_DIR/.env" ] || return 0
  grep -E "^$1=" "$BACKEND_DIR/.env" | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" | tr -d '\r'
}

# The production files must be in use, or `docker compose` is not production's
# stack. Compose takes COMPOSE_FILE from the shell before .env, so the one in
# effect is checked.
require_production_compose() {
  [ -f "$BACKEND_DIR/.env" ] || die "no apps/backend/.env: this is not an installed server (deployment guide, Part 3)."
  case "${COMPOSE_FILE-$(env_value COMPOSE_FILE)}" in
    *docker-compose.prod.yml*) ;;
    *) die "COMPOSE_FILE (in the shell, else apps/backend/.env) does not include docker-compose.prod.yml (deployment guide, Part 3)." ;;
  esac
}

# Nothing changed by hand, and nothing added: the image is built from the
# checkout, untracked files included. Ignored files (.env, node_modules, the
# state files, an evidence record) don't count. Untracked files are listed
# whatever the server's git settings say, and a git status that fails is not
# clean.
checkout_clean() {
  local status
  status=$(git -c status.showUntrackedFiles=all status --porcelain --untracked-files=all 2>/dev/null) || return 1
  [ -z "$status" ]
}

# The API of the stack `docker compose` runs here: AFRINOV_API_URL if given,
# else the address Compose publishes the API on (127.0.0.1:4000 in production,
# 4100 on a rehearsal beside it), so a check never reads another stack's API.
api_url() {
  if [ -n "${AFRINOV_API_URL:-}" ]; then printf '%s' "${AFRINOV_API_URL%/}"; return; fi
  local published
  published=$(docker compose port backend 4000 2>/dev/null | tail -n 1 | sed 's/^0\.0\.0\.0:/127.0.0.1:/')
  printf 'http://%s' "${published:-127.0.0.1:4000}"
}

# The smoke test against this stack's API. <script> is a copy when the
# checkout is about to change under it.
smoke_test() { # [script]
  AFRINOV_API_URL="$(api_url)" bash "${1:-$OPS_DIR/smoke-test.sh}"
}

# psql in the database container, as its own user, on its own database.
db_psql() { # <sql> [database]
  docker compose exec -T db sh -c 'psql -X -q -tA -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}" -c "$0"' "$1" "${2:-}"
}

db_name() { docker compose exec -T db sh -c 'printf %s "$POSTGRES_DB"'; }

# Waits until the API answers ready: the migrations ran and it reaches the database.
wait_ready() { # [seconds]
  local limit=${1:-300} waited=0
  while [ "$waited" -lt "$limit" ]; do
    if curl -fsS --max-time 5 "$(api_url)/health/ready" >/dev/null 2>&1; then return 0; fi
    sleep 5; waited=$((waited + 5))
  done
  return 1
}

# Balances below zero stop a version with the stock floor from starting (ADR-047).
below_zero_count() {
  db_psql 'SELECT count(*) FROM inventory_balances WHERE quantity < 0'
}

# One backup now; prints the file it kept. Fails if the backup failed.
backup_now() {
  local out file
  out=$(docker compose run --rm -T backup now 2>&1) || { printf '%s\n' "$out" >&2; return 1; }
  printf '%s\n' "$out" >&2
  file=$(printf '%s\n' "$out" | sed -n 's/.* kept \(afrinov-[0-9_-]*\.dump\.gpg\) .*/\1/p' | tail -n 1)
  [ -n "$file" ] || return 1
  printf '%s' "$file"
}

# Restores a backup into a new database, checked against the figures kept
# with it (backup/restore.sh), then puts it in place of the live database,
# which is kept under <kept>: never dropped. The API and the backup service
# must be stopped first. Both renames are one transaction, so there is never
# a moment with no database under the live name: PostgreSQL refuses CREATE and
# DROP DATABASE in a transaction, not a rename (rehearsed, VERIFICATION_EVIDENCE.md).
restore_into_place() { # <latest | backup file> <kept>
  local live restored
  live=$(db_name) || return 1
  restored="afrinov_restore_$(date -u +%Y%m%d_%H%M%S)"
  # Its last line says to point DATABASE_URL at the copy: here the rename below does that.
  docker compose run --rm -T --entrypoint /opt/afrinov-backup/restore.sh backup "$1" --into "$restored" 2>&1 \
    | grep -v 'point DATABASE_URL at it' >&2 || return 1
  db_psql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$live', '$restored') AND pid <> pg_backend_pid()" postgres >/dev/null
  db_psql "BEGIN; ALTER DATABASE \"$live\" RENAME TO \"$2\"; ALTER DATABASE \"$restored\" RENAME TO \"$live\"; COMMIT;" postgres
}

# The images Compose builds for the API and the backup service (named
# <project>-backend and <project>-backup, tag latest).
built_images() { docker compose config --images | grep -E -- '-(backend|backup)$' | sort -u; }

# Keeps the images now built under release-<commit>, so going back to that
# version starts them again without building: no network needed then.
keep_images() { # <commit>
  local img tag="release-${1:0:12}"
  for img in $(built_images); do
    docker image inspect "$img:latest" >/dev/null 2>&1 && docker tag "$img:latest" "$img:$tag"
  done
  return 0
}

# Makes the images kept for <commit> the ones Compose starts. Fails, changing
# nothing, unless every one was kept.
use_kept_images() { # <commit>
  local img tag="release-${1:0:12}"
  for img in $(built_images); do docker image inspect "$img:$tag" >/dev/null 2>&1 || return 1; done
  for img in $(built_images); do docker tag "$img:$tag" "$img:latest"; done
}

# Removes kept images other than those of the given commits.
prune_kept_images() { # <commit>...
  local img ref keep c
  for img in $(built_images); do
    for ref in $(docker image ls "$img" --format '{{.Tag}}' | grep '^release-' || true); do
      keep=0
      for c in "$@"; do [ "$ref" = "release-${c:0:12}" ] && keep=1; done
      [ "$keep" = 1 ] || docker image rm "$img:$ref" >/dev/null 2>&1 || true
    done
  done
}

# The server's own copy of the code's dependencies, for the scripts run on it
# (check:*, import:workbook, alerts). The containers build their own.
install_dependencies() {
  (cd "$PLATFORM_DIR" && npm ci --no-audit --no-fund && PRISMA_HIDE_UPDATE_MESSAGE=1 npm run -s db:generate --workspace=@afrinov/backend >/dev/null)
}

confirm() { # <question> <answer to type>
  [ "${ASSUME_YES:-}" = 1 ] && return 0
  local reply
  printf '\n%s\nType %s to go on, anything else to stop: ' "$1" "$2"
  read -r reply
  [ "$reply" = "$2" ]
}
