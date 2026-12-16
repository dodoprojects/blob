# Pocket Blobs (test build)

A pixel-art alien blob game: buy, merge, care for and sell little blobs. This repo puts the test build online at **blob.dodoprojects.co.uk**, behind one shared password for testers.

Testers sign in with the shared password plus their own name and a PIN they choose the first time. Each tester's game is saved on the server (and in their browser), so clearing the browser or switching device loses nothing, and testers never see each other's blobs.

Saves live in `/srv/blob/data/saves/` (one file per tester, plus a `.bak` of the save before it). The previous version is kept automatically, and an older copy from another device can never overwrite a newer one.

## What's in here

| File | What it does |
|---|---|
| `public/index.html` | The whole game, in one file |
| `server.js` | A tiny server: the sign-in page, the game, and saving each tester's game |
| `auth.js`, `manage.js` | The password and the admin commands |
| `analytics.js` | Tester analytics: play events, feedback notes and the `/admin` dashboard |
| `blob.service` | Tells Linux how to run the server |
| `server/` | Auto-deploy for `main` (the shared script, now knowing about blob too) |

The server runs privately on port 3004 (gym 3001, life 3002, nyk 3003). Caddy passes visitors to it. There's nothing to install: it only uses Node.

## Setting it up (once)

1. Point `blob.dodoprojects.co.uk` at the server in your DNS, like `nyk`.
2. Add the site to Caddy (`/etc/caddy/Caddyfile`), then `sudo systemctl reload caddy`:

```
blob.dodoprojects.co.uk {
    encode gzip
    reverse_proxy 127.0.0.1:3004
}
```

3. Make a read-only deploy key and add `/root/.ssh/deploy_blob.pub` to this repo on GitHub (Settings, Deploy keys, write access off):

```
sudo ssh-keygen -t ed25519 -N "" -C "dodoprojects server: blob" -f /root/.ssh/deploy_blob
sudo cat /root/.ssh/deploy_blob.pub
```

4. Clone and run the setup. It turns on auto-deploy:

```
sudo GIT_SSH_COMMAND='ssh -i /root/.ssh/deploy_blob -o IdentitiesOnly=yes' git clone git@github.com:dodoprojects/blob.git /srv/deploy/blob
sudo bash /srv/deploy/blob/server/setup.sh blob
```

5. Choose the testers' password:

```
sudo -u blobapp node /srv/blob/manage.js set-password
```

Note: the setup installs this repo's copy of the shared `autodeploy` script, which knows about gym, life, nyk and blob. If you later re-run the setup from another repo, its older copy won't know about blob, so update `server/autodeploy.sh` there too (add `|blob` in both places).

## Admin commands (run on the server)

```
sudo -u blobapp node /srv/blob/manage.js set-password   # new password (signs everyone out)
sudo -u blobapp node /srv/blob/manage.js sign-out-all   # sign everyone out, same password
sudo -u blobapp node /srv/blob/manage.js set-admin-password  # password for the /admin dashboard
sudo -u blobapp node /srv/blob/manage.js list-testers   # who has played, and when they last saved
sudo -u blobapp node /srv/blob/manage.js reset-pin NAME # a tester forgot their PIN: they choose a new one next time
```

## Tester analytics

While testers play, the game sends small batches of what they do (sessions, screens opened, actions such as feeding, merging, racing, new Blobdex finds, and any errors) to the server. Testers can also send notes from **Menu → Send feedback**. It is all stored on this server only: `data/events/<tester>.jsonl` and `data/feedback.jsonl`. The sign-in page tells testers this.

See it at **https://blob.dodoprojects.co.uk/admin**. Set its password once (any username works when signing in):

```
sudo -u blobapp node /srv/blob/manage.js set-admin-password
```

## Useful commands

```
sudo systemctl status blob            # is it running?
sudo journalctl -u blob -n 50          # the server's log
journalctl -u autodeploy@blob -n 30    # code deploys
```

## Updating the game

Replace `public/index.html` with the new build and push to `main`. It goes live within about a minute. Testers just refresh.

## Credits

Blob, scenery, toy and item art made with Sprite Fusion. Fonts: Press Start 2P and Pixelify Sans (Google Fonts).
