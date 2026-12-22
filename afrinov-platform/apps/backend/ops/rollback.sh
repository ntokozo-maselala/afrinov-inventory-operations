#!/usr/bin/env bash
# Undo a release that changed the database (ADR-088; deployment guide,
# Part 11). From apps/backend:
#
#   ops/rollback.sh [--yes]                       the last release deploy.sh noted
#   ops/rollback.sh <version> <backup file> [--yes]
#
# Migrations only go forward, so going back means the database as it was:
#   1. stops the API and the backup service;
#   2. restores the backup into a new database, checked against the figures
#      kept with it (backup/restore.sh), never over the live one;
#   3. keeps the live database under a new name (afrinov_failed_<time>),
#      never dropped, and puts the restored one in its place;
#   4. checks the earlier version out, installs and starts it, waits until
#      ready and smoke-tests it.
# Anything entered after the backup is in the kept database only: enter it
# again from the paper slips (backup-and-recovery.md, "Restoring in earnest").
#
# Everything is inside main(): the checkout replaces this file.
set -euo pipefail

main() {
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
  local args=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes) ASSUME_YES=1 ;;
      -*) die "unknown option $1" ;;
      *) args+=("$1") ;;
    esac
    shift
  done

  cd "$BACKEND_DIR"
  require_production_compose

  local previous backup
  if [ "${#args[@]}" -eq 2 ]; then
    previous=${args[0]}; backup=${args[1]}
  elif [ "${#args[@]}" -eq 0 ]; then
    [ -f "$STATE_FILE" ] || die "no release noted in $STATE_FILE. Give the version and the backup file: ops/rollback.sh <version> <backup file>"
    previous=$(sed -n 's/^PREVIOUS=//p' "$STATE_FILE"); backup=$(sed -n 's/^BACKUP=//p' "$STATE_FILE")
  else
    die "usage: ops/rollback.sh [<version> <backup file>] [--yes]"
  fi
  case "$backup" in afrinov-*.dump.gpg) ;; *) die "$backup is not a backup file name (afrinov-<date>_<time>.dump.gpg)." ;; esac
  local target
  target=$(git rev-parse --verify --quiet "$previous^{commit}") || die "$previous is not a version in the repository."
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "files in the checkout were changed by hand (git status). Put them back first."

  local live stamp kept restored
  live=$(db_name) || die "could not reach the database container. docker compose ps"
  stamp=$(date -u +%Y%m%d_%H%M%S)
  kept="afrinov_failed_$stamp"
  restored="afrinov_rollback_$stamp"

  say "Going back"
  echo "Version:   $(git describe --tags --always "$target")"
  echo "Database:  restored from $backup"
  echo "The live database $live is kept as $kept. Entries made after the backup are only there, to be entered again."
  confirm "The store can't use the system until this is done." ROLLBACK || die "nothing was changed."

  say "1. Stop the API and the backup service"
  docker compose stop backend backup

  say "2. Restore $backup into a new database"
  docker compose run --rm -T --entrypoint /opt/afrinov-backup/restore.sh backup "$backup" --into "$restored" \
    || die "the restore failed, so nothing else was changed. Start the API again with docker compose up -d, then look at the backup: docker compose logs backup"

  say "3. Put it in place of $live, keeping $live as $kept"
  db_psql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$live', '$restored') AND pid <> pg_backend_pid()" postgres >/dev/null
  db_psql "ALTER DATABASE \"$live\" RENAME TO \"$kept\"" postgres
  db_psql "ALTER DATABASE \"$restored\" RENAME TO \"$live\"" postgres

  say "4. Install $(git describe --tags --always "$target")"
  git checkout --quiet --detach "$target"
  (cd "$PLATFORM_DIR" && npm ci --no-audit --no-fund)
  docker compose up -d --build
  wait_ready 300 || { docker compose logs --tail 40 backend >&2; die "the API did not become ready."; }
  "$OPS_DIR/smoke-test.sh" || die "the smoke test failed after going back."

  printf '%s ROLLBACK to %s from backup %s (kept %s)\n' "$(now_utc)" "$target" "$backup" "$kept" >> "$HISTORY_FILE"
  rm -f "$STATE_FILE"
  say "Back on $(git describe --tags --always "$target")"
  echo "The screens: if the release had published new ones, build and publish this version's (deployment guide, Part 11)."
  echo "The failed release's database is kept as $kept. Drop it only once every entry made after the backup is entered again."
}

main "$@"
exit
