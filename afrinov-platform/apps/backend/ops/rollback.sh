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

  local live kept
  live=$(db_name) || die "could not reach the database container. docker compose ps"
  kept="afrinov_failed_$(date -u +%Y%m%d_%H%M%S)"

  say "Going back"
  echo "Version:   $(git describe --tags --always "$target")"
  echo "Database:  restored from $backup"
  echo "The live database $live is kept as $kept. Entries made after the backup are only there, to be entered again."
  confirm "The store can't use the system until this is done." ROLLBACK || die "nothing was changed."

  say "1. Stop the API and the backup service"
  docker compose stop backend backup

  say "2. Restore $backup and put it in place of $live, keeping $live as $kept"
  restore_into_place "$backup" "$kept" \
    || die "the restore failed, so the live database is as it was. Start the API again with docker compose up -d, then look at the backup: docker compose logs backup"

  say "3. Start $(git describe --tags --always "$target") again"
  git checkout --quiet --detach "$target"
  # The images deploy.sh kept for this version start without building, so
  # going back needs no network. Built again only if they weren't kept.
  if use_kept_images "$target"; then
    echo "Using the images kept when it was replaced."
    docker compose up -d --no-build
  else
    echo "No images were kept for it: building them (this needs the network)."
    docker compose up -d --build || die "the build failed, so the API is stopped. Try again when the network is back: docker compose up -d --build"
  fi
  wait_ready 300 || { docker compose logs --tail 40 backend >&2; die "the API did not become ready."; }
  "$OPS_DIR/smoke-test.sh" || die "the smoke test failed after going back."

  local screens
  screens=$( [ -f "$STATE_FILE" ] && sed -n 's/^SCREENS=//p' "$STATE_FILE" || true)
  if [ -n "$screens" ] && [ -d "$screens-previous" ]; then
    say "4. The screens as they were"
    sudo rsync -a --delete "$screens-previous/" "$screens/"
  fi

  # Only the scripts run on the server need these; the system already runs.
  install_dependencies \
    || echo "WARNING: npm ci failed (the network?). The system runs; before using npm run check:* or alerts, run in afrinov-platform: npm ci && npm run db:generate --workspace=@afrinov/backend" >&2

  printf '%s ROLLBACK to %s from backup %s (kept %s)\n' "$(now_utc)" "$target" "$backup" "$kept" >> "$HISTORY_FILE"
  rm -f "$STATE_FILE"
  say "Back on $(git describe --tags --always "$target")"
  echo "The failed release's database is kept as $kept. Drop it only once every entry made after the backup is entered again."
}

main "$@"
exit
