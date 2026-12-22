#!/usr/bin/env bash
# Install a version of the Afrinov OMS on this server (ADR-088; deployment
# guide, Part 11, "Installing a new version"). From apps/backend:
#
#   ops/deploy.sh <tag or commit> [--yes] [--no-screens]
#
# In order, stopping at the first thing wrong, before anything changes:
#   1. the checkout is clean, the version exists, carries these release
#      scripts and has every database change the installed one has;
#   2. no balance is below zero (ADR-047);
#   3. a backup is taken now, and its file noted for rollback.sh;
#   4. it says which database changes (migrations) the version brings.
# Then: checks the version out and installs. A failure up to here changes
# nothing that runs: the checkout goes back by itself. Then the cutover: it
# rebuilds and starts the API (which applies the migrations), waits until it
# is ready, smoke-tests it, and builds and publishes the screens. On a failure
# from the cutover on it says the way back.
#
# A tag or a commit on main is what goes out (release-process.md); the script
# checks what it can, not where a commit came from.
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
  checkout_clean \
    || die "the checkout has files changed or added by hand (git status). Put them back or remove them first: a release installs what is in the repository, nothing else."
  git fetch --quiet --tags origin || die "could not fetch from origin (the server needs read access to the repository: deployment guide, Part 2)."
  # Global, not local: the EXIT trap's way_back runs after main has gone,
  # when its locals no longer exist.
  current="" target=""
  current=$(git rev-parse HEAD)
  target=$(git rev-parse --verify --quiet "$ref^{commit}") || die "$ref is not a tag or commit in the repository."
  echo "Installed now: $(git describe --tags --always "$current")"
  echo "To install:    $(git describe --tags --always "$target")"
  [ "$current" != "$target" ] || { echo "That version is already installed: nothing to do."; return 0; }

  # A version from before these scripts can't be gone back from with them.
  local f
  for f in deploy.sh rollback.sh restore.sh smoke-test.sh lib.sh; do
    git cat-file -e "$target:./ops/$f" 2>/dev/null \
      || die "$ref has no ops/$f: it is older than the release scripts (ADR-088), so a failure could not be undone with them. Install a later version."
  done

  local removed
  added=""
  removed=$(git diff --name-only --diff-filter=D "$current" "$target" -- prisma/migrations | grep -c '/migration.sql$' || true)
  [ "$removed" -eq 0 ] || die "$ref lacks database changes the installed version has: it is older. Going back across a database change is ops/rollback.sh, never deploy.sh."
  added=$(git diff --name-only --diff-filter=A "$current" "$target" -- prisma/migrations | grep '/migration.sql$' | sed 's#.*/migrations/\([^/]*\)/migration.sql#\1#' || true)

  say "2. No balance below zero"
  local below
  below=$(below_zero_count) || die "could not read the database. Is it running? docker compose ps"
  [ "$below" = 0 ] || die "$below balance(s) are below zero. Correct each with an adjustment first (deployment guide, Part 11)."
  echo "None."

  say "3. A backup before the change"
  backup=""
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

  # rollback.sh reads this. CUTOVER is added only once the new version starts:
  # before that the database is untouched and there is nothing to roll back.
  printf 'PREVIOUS=%s\nTARGET=%s\nBACKUP=%s\nMIGRATIONS=%s\nSTARTED=%s\n' \
    "$current" "$target" "$backup" "$(printf '%s' "$added" | grep -c . || true)" "$(now_utc)" > "$STATE_FILE"

  step="" cutover=0
  # Run by the EXIT trap below on any stop: a command failing, in a function
  # too (an ERR trap misses those), or die.
  # shellcheck disable=SC2329
  way_back() {
    printf '\nThe release stopped at: %s\n' "$step" >&2
    if [ "$cutover" = 0 ]; then
      # Nothing that runs has changed: the API and the database are the
      # installed version's. Put the checkout and the image tags back, so a
      # later `docker compose up` starts the installed version, not a half build.
      git checkout --quiet --detach "$current" 2>/dev/null || true
      use_kept_images "$current" 2>/dev/null || true
      rm -f "$STATE_FILE"
      echo "Nothing running was changed: the API and the database are as they were, and the checkout is back on $(git describe --tags --always "$current")." >&2
      case "$step" in
        "npm ci"|"building the images")
          install_dependencies >/dev/null 2>&1 \
            || echo "Before using npm run check:* or alerts, run in afrinov-platform: npm ci && npm run db:generate --workspace=@afrinov/backend" >&2 ;;
      esac
      printf '%s %s -> %s STOPPED before the cutover at %s (backup %s)\n' "$(now_utc)" "$current" "$target" "$step" "$backup" >> "$HISTORY_FILE"
      return
    fi
    if [ -n "$added" ]; then
      echo "This version brings database changes. Way back: ops/rollback.sh (restores $backup and reinstalls $(git describe --tags --always "$current"))." >&2
    else
      echo "No database changes. Way back: ops/deploy.sh $current" >&2
    fi
    printf '%s %s -> %s FAILED at %s (backup %s)\n' "$(now_utc)" "$current" "$target" "$step" "$backup" >> "$HISTORY_FILE"
  }
  trap '[ "$?" = 0 ] || way_back' EXIT

  step="keeping the images of the version installed now"; say "5. Install"
  # So rollback.sh can start them again without building, and without the network.
  keep_images "$current"
  step="checking out $ref"
  git checkout --quiet --detach "$target"
  step="npm ci"
  install_dependencies
  step="building the images"
  docker compose build

  step="starting the API"
  cutover=1
  echo "CUTOVER=$(now_utc)" >> "$STATE_FILE"
  docker compose up -d
  step="waiting for the API to be ready"
  echo "Waiting for the API (it applies the database changes first)..."
  wait_ready 300 || { docker compose logs --tail 40 backend >&2; false; }
  step="smoke test"; say "6. Smoke test"
  smoke_test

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
  trap - EXIT
  keep_images "$target"
  prune_kept_images "$current" "$target"

  printf '%s %s -> %s OK (backup %s)\n' "$(now_utc)" "$current" "$target" "$backup" >> "$HISTORY_FILE"
  say "Installed $(git describe --tags --always "$target")"
  echo "Sign in and open Stock and Movements. Backup taken first: $backup."
}

main "$@"
exit
