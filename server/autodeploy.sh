#!/bin/bash
# Auto-deploy: puts the latest code from GitHub live.
# The server runs this every minute for each app (see autodeploy@.timer):
#   1. Ask GitHub whether main has a new commit.
#   2. If it does, copy the code into /srv/<app>, never touching /srv/<app>/data.
#   3. Restart the app. If it doesn't come back up, put the previous version back.
#
# Run by hand:  sudo autodeploy gym          (only deploys if something changed)
#               sudo autodeploy gym --force  (deploys even if nothing changed)
# See what it did:  journalctl -u autodeploy@gym -n 30

set -euo pipefail

APP="${1:-}"
FORCE="${2:-}"
case "$APP" in
  gym|life|nyk|blob) ;;
  *) echo "Usage: autodeploy gym|life|nyk|blob [--force]"; exit 1 ;;
esac

# The paths can be changed for testing; on the server they're always the defaults.
SRC="${SRC_BASE:-/srv/deploy}/$APP"          # the copy of the GitHub repo
DEST="${DEST_BASE:-/srv}/$APP"               # where the running app lives
STATE="${STATE_DIR:-/var/lib/autodeploy}"    # notes on which commits were tried and which work
UNITS="${UNIT_DIR:-/etc/systemd/system}"
RUN_AS="${APP}app"

mkdir -p "$STATE"
cd "$SRC"

git fetch -q origin main
NEW=$(git rev-parse origin/main)
TRIED=$(cat "$STATE/$APP.tried" 2>/dev/null || true)   # the last commit we attempted
GOOD=$(cat "$STATE/$APP.good" 2>/dev/null || true)     # the last commit that actually started

if [ "$NEW" = "$TRIED" ] && [ "$FORCE" != "--force" ]; then
  exit 0                                     # nothing new: stay quiet
fi

# Each step checks itself and stops on failure. (Bash ignores "set -e" inside a
# function that's called from an "if", so it can't be relied on here.)
install_commit() {
  git reset -q --hard "$1" || return 1

  # Refuse code that doesn't even parse, before anything is copied.
  node --check server.js || { echo "!! server.js has a syntax error"; return 1; }

  # First time only: the app's own powerless account and its data folder.
  if ! id "$RUN_AS" >/dev/null 2>&1; then
    useradd --system --home "$DEST" --shell /usr/sbin/nologin "$RUN_AS" || return 1
    echo "Created the $RUN_AS account"
  fi
  mkdir -p "$DEST/data" || return 1
  chown "$RUN_AS:$RUN_AS" "$DEST/data" || return 1

  # Copy the code. --checksum compares contents, so a change is never missed.
  # --delete removes files that were deleted on GitHub, but data/ is excluded,
  # so databases, keys and backups are never touched.
  rsync -a --checksum --delete --no-owner --no-group \
    --exclude data --exclude .git --exclude .github --exclude .DS_Store \
    ./ "$DEST/" || { echo "!! Copying the files failed"; return 1; }
  find "$DEST" -path "$DEST/data" -prune -o -exec chmod a+rX {} + || return 1

  # Keep the service and backup definitions in step with the repo.
  for unit in "$APP.service" "$APP-backup.service" "$APP-backup.timer"; do
    if [ -f "$unit" ]; then cp "$unit" "$UNITS/" || return 1; fi
  done
  systemctl daemon-reload || return 1
  systemctl enable -q "$APP" || return 1
  if [ -f "$APP-backup.timer" ]; then systemctl enable -q --now "$APP-backup.timer" || return 1; fi

  systemctl restart "$APP" || return 1
  sleep 3
  systemctl is-active -q "$APP" || { echo "!! $APP isn't running after the restart"; return 1; }
}

echo "Deploying $APP ${NEW:0:7}: $(git log -1 --format=%s "$NEW")"
# Note the attempt first, so a broken commit isn't retried every minute.
# The next push deploys as normal.
echo "$NEW" > "$STATE/$APP.tried"

if install_commit "$NEW"; then
  echo "$NEW" > "$STATE/$APP.good"
  echo "$APP is live on ${NEW:0:7}"
  exit 0
fi

echo "!! $APP failed to start on ${NEW:0:7}"
if [ -n "$GOOD" ] && [ "$GOOD" != "$NEW" ]; then
  echo "Putting back the last working version ${GOOD:0:7}"
  if install_commit "$GOOD"; then
    echo "$APP is back on ${GOOD:0:7}"
  else
    echo "!! The last working version didn't start either. Check: journalctl -u $APP -n 50"
  fi
else
  echo "!! No earlier working version to go back to. Check: journalctl -u $APP -n 50"
fi
exit 1
