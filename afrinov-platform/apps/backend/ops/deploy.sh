#!/usr/bin/env bash
# Install a version of the Afrinov OMS on this server (ADR-088; deployment
# guide, Part 11, "Installing a new version"). From apps/backend:
#
#   ops/deploy.sh <tag or commit> [--yes] [--no-screens]
#
# In order, stopping at the first thing wrong, before anything changes:
#   1. the checkout is clean and the version exists;
#   2. no balance is below zero (ADR-047);
#   3. a backup is taken now, and its file noted for rollback.sh;
#   4. it says which database changes (migrations) the version brings.
# Then: checks the version out, installs, rebuilds and starts the API (which
# applies the migrations), waits until it is ready, smoke-tests it, and builds
# and publishes the screens. On a failure after step 4 it says the way back.
#
# --yes answers the question for you (a rehearsal); --no-screens leaves the
# screens alone (the rehearsal has no nginx). FRONTEND_DIR is where nginx
# serves them from (default /srv/afrinov/frontend).
#
# Everything is inside main(): bash reads a script as it runs, and the
# checkout replaces this file.
set -euo pipefail

main() {
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
  local ref="" screens=1
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes) ASSUME_YES=1 ;;
      --no-screens) screens=0 ;;
      -*) die "unknown option $1. Usage: ops/deploy.sh <tag or commit> [--yes] [--no-screens]" ;;
      *) [ -z "$ref" ] || die "one version at a time"; ref=$1 ;;
    esac
    shift
  done
  [ -n "$ref" ] || die "usage: ops/deploy.sh <tag or commit> [--yes] [--no-screens]"
  local frontend_dir="${FRONTEND_DIR:-/srv/afrinov/frontend}"

  cd "$BACKEND_DIR"
  require_production_compose

  say "1. The checkout and the version"
  [ -z "$(git status --porcelain --untracked-files=no)" ] \
    || die "files in the checkout were changed by hand (git status). Put them back first: a release installs what is in the repository, nothing else."
  git fetch --quiet --tags origin || die "could not fetch from origin."
  local current target
  current=$(git rev-parse HEAD)
  target=$(git rev-parse --verify --quiet "$ref^{commit}") || die "$ref is not a tag or commit in the repository."
  echo "Installed now: $(git describe --tags --always "$current")"
  echo "To install:    $(git describe --tags --always "$target")"
  [ "$current" != "$target" ] || { echo "That version is already installed: nothing to do."; return 0; }

  local removed added
  removed=$(git diff --name-only --diff-filter=D "$current" "$target" -- prisma/migrations | grep -c '/migration.sql$' || true)
  [ "$removed" -eq 0 ] || die "$ref has fewer database changes than the version installed: it is older. Going back across a database change is ops/rollback.sh, never deploy.sh."
  added=$(git diff --name-only --diff-filter=A "$current" "$target" -- prisma/migrations | grep '/migration.sql$' | sed 's#.*/migrations/\([^/]*\)/migration.sql#\1#' || true)

  say "2. No balance below zero"
  local below
  below=$(below_zero_count) || die "could not read the database. Is it running? docker compose ps"
  [ "$below" = 0 ] || die "$below balance(s) are below zero. Correct each with an adjustment first (deployment guide, Part 11)."
  echo "None."

  say "3. A backup before the change"
  local backup
  backup=$(backup_now) || die "the backup failed, so nothing was changed. docker compose logs backup"
  echo "Kept $backup."

  say "4. What this version changes in the database"
  if [ -n "$added" ]; then
    printf 'It brings %s database change(s):\n%s\n' "$(printf '%s\n' "$added" | wc -l | tr -d ' ')" "$(printf '%s\n' "$added" | sed 's/^/  /')"
    echo "They only go forward. If this release fails, the way back is ops/rollback.sh, which restores $backup: anything entered after it is entered again."
  else
    echo "None: the way back, if needed, is ops/deploy.sh $(git describe --tags --always "$current")."
  fi
  confirm "Install $(git describe --tags --always "$target") now?" yes || die "not installed. Nothing was changed apart from the backup."

  # Noted before anything changes, so rollback.sh knows the way back.
  printf 'PREVIOUS=%s\nTARGET=%s\nBACKUP=%s\nMIGRATIONS=%s\nSTARTED=%s\n' \
    "$current" "$target" "$backup" "$(printf '%s' "$added" | grep -c . || true)" "$(now_utc)" > "$STATE_FILE"

  local step=""
  # Called by the ERR trap below.
  # shellcheck disable=SC2329
  way_back() {
    printf '\nThe release stopped at: %s\n' "$step" >&2
    if [ -n "$added" ]; then
      echo "This version brings database changes. Way back: ops/rollback.sh (restores $backup and reinstalls $(git describe --tags --always "$current"))." >&2
    else
      echo "No database changes. Way back: ops/deploy.sh $current" >&2
    fi
    printf '%s %s -> %s FAILED at %s (backup %s)\n' "$(now_utc)" "$current" "$target" "$step" "$backup" >> "$HISTORY_FILE"
  }
  trap 'way_back' ERR

  step="keeping the images of the version installed now"; say "5. Install"
  # So rollback.sh can start them again without building, and without the network.
  keep_images "$current"
  step="checking out $ref"
  git checkout --quiet --detach "$target"
  step="npm ci"
  (cd "$PLATFORM_DIR" && npm ci --no-audit --no-fund)
  step="building and starting the API"
  docker compose up -d --build
  step="waiting for the API to be ready"
  echo "Waiting for the API (it applies the database changes first)..."
  wait_ready 300 || { docker compose logs --tail 40 backend >&2; false; }
  step="smoke test"; say "6. Smoke test"
  "$OPS_DIR/smoke-test.sh"

  if [ "$screens" = 1 ]; then
    step="building the screens"; say "7. The screens"
    (cd "$PLATFORM_DIR" && npm run build --workspace=@afrinov/frontend)
    step="keeping the screens now published, in $frontend_dir-previous"
    if [ -d "$frontend_dir" ]; then
      sudo rsync -a --delete "$frontend_dir/" "$frontend_dir-previous/"
      echo "SCREENS=$frontend_dir" >> "$STATE_FILE"
    fi
    step="publishing the screens to $frontend_dir"
    sudo rsync -a --delete "$PLATFORM_DIR/apps/frontend/dist/" "$frontend_dir/"
  else
    say "7. The screens: left alone (--no-screens)"
  fi
  trap - ERR
  keep_images "$target"
  prune_kept_images "$current" "$target"

  printf '%s %s -> %s OK (backup %s)\n' "$(now_utc)" "$current" "$target" "$backup" >> "$HISTORY_FILE"
  say "Installed $(git describe --tags --always "$target")"
  echo "Sign in and open Stock and Movements. Backup taken first: $backup."
}

main "$@"
exit
