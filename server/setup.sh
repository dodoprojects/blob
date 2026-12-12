#!/bin/bash
# One-time setup of auto-deploy for one app. Run on the server after cloning:
#   sudo bash /srv/deploy/gym/server/setup.sh gym
# Safe to run again (for example after autodeploy.sh changes): it just reinstalls.

set -euo pipefail

APP="${1:-}"
case "$APP" in
  gym|life|nyk|blob) ;;
  *) echo "Usage: sudo bash setup.sh gym|life|nyk|blob"; exit 1 ;;
esac
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }

REPO="/srv/deploy/$APP"
KEY="/root/.ssh/deploy_$APP"
[ -d "$REPO/.git" ] || { echo "Clone the repo to $REPO first."; exit 1; }
[ -f "$KEY" ] || { echo "Missing the deploy key $KEY."; exit 1; }

# 1. A short name for GitHub that always uses this app's read-only key,
#    and only trusts GitHub's published server key.
grep -q '^github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' /root/.ssh/known_hosts 2>/dev/null \
  || echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' >> /root/.ssh/known_hosts
if ! grep -q "^Host github-$APP\$" /root/.ssh/config 2>/dev/null; then
  cat >> /root/.ssh/config <<CONF

Host github-$APP
  HostName github.com
  User git
  IdentityFile $KEY
  IdentitiesOnly yes
  HostKeyAlgorithms ssh-ed25519
  StrictHostKeyChecking yes
CONF
  chmod 600 /root/.ssh/config
fi
git -C "$REPO" remote set-url origin "github-$APP:dodoprojects/$APP.git"

# 2. Install the deploy script and the every-minute timer.
install -m 755 "$REPO/server/autodeploy.sh" /usr/local/sbin/autodeploy
install -m 644 "$REPO/server/autodeploy@.service" "$REPO/server/autodeploy@.timer" /etc/systemd/system/
systemctl daemon-reload

# 3. Deploy now, then switch on the timer.
autodeploy "$APP" --force
systemctl enable -q --now "autodeploy@$APP.timer"
echo
echo "Auto-deploy is on for $APP. Every push to main goes live within about a minute."
echo "See what it's done:  journalctl -u autodeploy@$APP -n 30"
