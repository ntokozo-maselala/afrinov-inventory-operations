#!/usr/bin/env bash
# Put a backup in place of the live database (ADR-088; backup-and-recovery.md,
# "Restoring in earnest"): after the server or the database is lost, or the
# data is damaged. The version installed stays as it is (to go back to an
# earlier version too, use rollback.sh). From apps/backend:
#
#   ops/restore.sh latest [--yes]            the newest copy, off site if BACKUP_REMOTE is set
#   ops/restore.sh <backup file> [--yes]     an older one, e.g. daily/afrinov-<date>_<time>.dump.gpg
#
# Stops the API and the backup service, restores into a new database checked
# against the figures kept with the backup, keeps the live database as
# afrinov_replaced_<time> (never dropped), starts again, waits until ready,
# smoke-tests, and takes a backup of what is now live. Anything entered after
# the backup was taken is gone from the live system: enter it again from the
# paper slips. It exits 1 if the backup afterwards fails: the restored system
# runs, but its copies still start from before the restore until one is taken.
#
# On a new server, "latest" finds the off-site copies only once BACKUP_REMOTE
# and the off-site access are set again (backup-and-recovery.md, "The server is
# lost"); without them it means the newest copy on this server's own disk.
set -euo pipefail

main() {
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
  local source=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes) ASSUME_YES=1 ;;
      -*) die "unknown option $1" ;;
      *) [ -z "$source" ] || die "one backup at a time"; source=$1 ;;
    esac
    shift
  done
  [ -n "$source" ] || die "usage: ops/restore.sh latest|<backup file> [--yes]"

  cd "$BACKEND_DIR"
  require_production_compose

  local live kept
  live=$(db_name) || die "could not reach the database container. Start it: docker compose up -d db"
  kept="afrinov_replaced_$(date -u +%Y%m%d_%H%M%S)"

  say "Restoring"
  if [ "$source" = latest ] && [ -z "${BACKUP_REMOTE-$(env_value BACKUP_REMOTE)}" ]; then
    echo "BACKUP_REMOTE is not set, so latest is the newest copy on this server's disk, not off site."
    echo "After losing the server, set BACKUP_REMOTE and the off-site access first (backup-and-recovery.md, \"The server is lost\")."
  fi
  echo "From:      $source"
  echo "Into:      $live, the live database, which is kept as $kept"
  confirm "The store can't use the system until this is done, and entries made after the backup are entered again." RESTORE \
    || die "nothing was changed."

  say "1. Stop the API and the backup service"
  docker compose stop backend backup

  say "2. Restore and put it in place"
  restore_into_place "$source" "$kept" \
    || die "the restore failed, so the live database is as it was. Start the API again with docker compose up -d, then look at the backup: docker compose logs backup"

  say "3. Start again"
  docker compose up -d
  wait_ready 300 || { docker compose logs --tail 40 backend >&2; die "the API did not become ready."; }
  smoke_test || die "the smoke test failed after the restore."

  say "4. A backup of the restored database"
  # The next copy, and the off-site one, start from what is live now.
  local fresh
  if ! fresh=$(backup_now); then
    printf '%s RESTORE from %s (kept %s), backup afterwards FAILED\n' "$(now_utc)" "$source" "$kept" >> "$HISTORY_FILE"
    die "restored and running, but the backup afterwards failed, so the copies still start from before the restore. docker compose logs backup; when it is fixed: docker compose run --rm backup now"
  fi
  echo "Kept $fresh."

  printf '%s RESTORE from %s (kept %s)\n' "$(now_utc)" "$source" "$kept" >> "$HISTORY_FILE"
  say "Restored"
  echo "Now: npm run check:issued-stock, and the other checks of backup-and-recovery.md, then enter the day's slips again."
  echo "The database it replaced is kept as $kept. Drop it only once nothing more is needed from it."
}

main "$@"
exit
