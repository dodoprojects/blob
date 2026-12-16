'use strict';
// Pocket Blobs test server.
// Testers sign in with the shared tester password plus their own name and PIN.
// Each tester's game is saved on the server, so clearing the browser or switching
// device loses nothing. No packages needed, just Node.
//
// Set the shared password with:
//   sudo -u blobapp node /srv/blob/manage.js set-password

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3004);
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const GAME = path.join(__dirname, 'public', 'index.html');
const COOKIE = 'blob_pass';
const COOKIE_DAYS = 60;

fs.mkdirSync(DATA, { recursive: true });
const SAVES = path.join(DATA, 'saves');
fs.mkdirSync(SAVES, { recursive: true });
const USERS = path.join(DATA, 'users.json');
const { checkPassword, hashPassword, loadSecret } = require('./auth');
const analytics = require('./analytics');

// ---------- testers and their saves ----------
const readUsers = () => { try { return JSON.parse(fs.readFileSync(USERS, 'utf8')); } catch { return {}; } };
const writeAtomic = (file, text) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file); };
const idFor = (name) => crypto.createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 20);
const cleanName = (s) => String(s || '').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
const htmlSafe = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));

// The game file is read once at start-up (~2 MB). Each tester gets it with their name and
// saved game slipped in just before the game's own script.
const gameHtml = fs.readFileSync(GAME, 'utf8');
const PUBLIC_FILES = {};
for (const [name, type] of [['apple-touch-icon.png', 'image/png'], ['favicon.png', 'image/png'], ['icon-192.png', 'image/png'], ['icon-512.png', 'image/png'], ['icon-maskable-512.png', 'image/png'], ['manifest.webmanifest', 'application/manifest+json']]) {
  try { PUBLIC_FILES['/' + name] = { type, body: fs.readFileSync(path.join(__dirname, 'public', name)) }; } catch {}
}
PUBLIC_FILES['/favicon.ico'] = PUBLIC_FILES['/favicon.png'];
const SLOT = gameHtml.indexOf('<script>');
function gameFor(user) {
  let save = 'null';
  try { const text = fs.readFileSync(path.join(SAVES, user.id + '.json'), 'utf8'); JSON.parse(text); save = text; } catch {}
  const boot = { id: user.id, name: user.name, now: Date.now() }; // the game keeps time by the server's clock, not the phone's
  const js = `window.BLOB_SERVER=${JSON.stringify(boot)};window.BLOB_SERVER.save=${save};`.replace(/</g, '\\u003c');
  return gameHtml.slice(0, SLOT) + '<script>' + js + '</script>' + gameHtml.slice(SLOT);
}

// ---------- sign-in cookie ----------
// The cookie holds the tester's id, an expiry and a signature made with the server's secret.
// Changing the shared password makes a new secret, which signs everyone out.
function sign(secret, id, expires) {
  return id + '.' + expires + '.' + crypto.createHmac('sha256', secret).update('blob:' + id + ':' + expires).digest('base64url');
}
function userFromCookie(req) {
  const secret = loadSecret(DATA);
  const m = /(?:^|;\s*)blob_pass=([^;]+)/.exec(req.headers.cookie || '');
  if (!secret || !m) return null;
  const [id, exp] = m[1].split('.');
  if (!/^[0-9a-f]{20}$/.test(id || '') || !/^\d+$/.test(exp || '') || Number(exp) < Date.now()) return null;
  const want = Buffer.from(sign(secret, id, exp)), got = Buffer.from(m[1]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const u = readUsers()[id];
  return u ? { id, name: u.name } : null;
}

// Slow down guessing: 8 wrong tries per 10 minutes per address.
const tries = new Map();
function recent(ip) {
  const now = Date.now(), list = (tries.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  tries.set(ip, list);
  return list;
}
setInterval(() => { for (const ip of tries.keys()) if (!recent(ip).length) tries.delete(ip); }, 600000).unref();

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};
const HTML = { 'Content-Type': 'text/html; charset=utf-8' };

function loginPage(message, name) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Pocket Blobs · testers</title>
<meta name="theme-color" content="#12102A">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Pocket Blobs">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="manifest" href="/manifest.webmanifest">
<style>
  html,body{margin:0;min-height:100%;background:#1B1740;color:#EDEBFF;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  main{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
  form{width:100%;max-width:340px;background:#2A2463;border:4px solid #0E0B24;box-shadow:0 6px 0 #0E0B24;padding:24px 22px;display:flex;flex-direction:column;gap:10px}
  h1{margin:0 0 4px;font-size:22px}
  p{margin:0;color:#B9B3E8;font-size:15px;line-height:1.4}
  .hint{font-size:13px}
  label{font-size:12px;color:#B9B3E8;text-transform:uppercase;letter-spacing:1px;margin-top:6px}
  input{font-size:18px;padding:11px;border:3px solid #0E0B24;background:#EDEBFF;color:#14102A;border-radius:0}
  input:focus{outline:3px solid #6EE7B7;outline-offset:0}
  button{margin-top:8px;font-size:16px;font-weight:700;padding:13px;border:3px solid #0E0B24;background:#6EE7B7;color:#0B2A1F;cursor:pointer;box-shadow:0 4px 0 #0E0B24}
  button:active{transform:translateY(2px);box-shadow:0 2px 0 #0E0B24}
  .err{color:#FF9CB0;font-size:14px;min-height:1em}
</style></head><body><main>
<form method="post" action="/login" autocomplete="off">
  <h1>Pocket Blobs</h1>
  <p>This is a private test. Your blobs are saved to your name, so you can carry on from any device.</p>
  <label for="pw">Tester password</label>
  <input id="pw" name="password" type="password" required autofocus>
  <label for="nm">Your name</label>
  <input id="nm" name="name" maxlength="20" required value="${htmlSafe(name || '')}">
  <label for="pin">Your PIN</label>
  <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" required>
  <p class="hint">First time? Choose any 4 to 8 digit PIN and remember it. Use the same name and PIN next time.</p>
  <p class="hint">To help improve the game, we record how you play (what you tap, when and for how long) along with any feedback you send. It stays on our server and is only used for this test.</p>
  <div class="err" role="alert">${htmlSafe(message || '')}</div>
  <button type="submit">Play</button>
</form></main></body></html>`;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}
function readBody(req, limit, done) {
  const chunks = []; let size = 0, over = false;
  req.on('data', (c) => { size += c.length; if (size > limit) { over = true; req.destroy(); } else chunks.push(c); });
  req.on('end', () => { if (!over) done(Buffer.concat(chunks).toString('utf8')); });
}

const trackHandler = analytics({ DATA, readUsers, htmlSafe, checkPassword, send, readBody, recent, HTML });

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  // ---- signing in ----
  if (req.method === 'POST' && url.pathname === '/login') {
    return readBody(req, 4096, (body) => {
      const form = new URLSearchParams(body);
      const name = cleanName(form.get('name')), pin = String(form.get('pin') || '');
      if (recent(ip).length >= 8) return send(res, 429, loginPage('Too many tries. Please wait a few minutes.', name), HTML);
      const fail = (msg) => { recent(ip).push(Date.now()); send(res, 401, loginPage(msg, name), HTML); };

      let stored = '';
      try { stored = fs.readFileSync(path.join(DATA, 'password'), 'utf8').trim(); } catch {}
      if (!stored) return send(res, 503, loginPage('The tester password hasn’t been set up yet.', name), HTML);
      if (!checkPassword(form.get('password') || '', stored)) return fail('That tester password isn’t right.');
      if (name.length < 2) return send(res, 400, loginPage('Please enter your name (letters and numbers).', name), HTML);
      if (!/^\d{4,8}$/.test(pin)) return send(res, 400, loginPage('Your PIN needs to be 4 to 8 digits.', name), HTML);

      const users = readUsers(), id = idFor(name);
      if (users[id] && users[id].pin) {
        if (!checkPassword(pin, users[id].pin)) return fail(`That PIN doesn’t match the name ${name}. If this is a new player, pick a different name.`);
      } else {
        users[id] = { ...(users[id] || {}), name: users[id]?.name || name, pin: hashPassword(pin), created: users[id]?.created || new Date().toISOString() };
        delete users[id].pinReset;
        writeAtomic(USERS, JSON.stringify(users, null, 1));
        console.log('New tester: ' + name);
      }
      const expires = String(Date.now() + COOKIE_DAYS * 864e5);
      const cookie = `${COOKIE}=${sign(loadSecret(DATA), id, expires)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
      send(res, 303, '', { Location: '/', 'Set-Cookie': cookie });
    });
  }

  if (url.pathname === '/logout') {
    return send(res, 303, '', { Location: '/', 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }

  // ---- saving a game (the game sends this every few seconds while you play) ----
  if (url.pathname === '/api/save' && (req.method === 'PUT' || req.method === 'POST')) {
    const user = userFromCookie(req);
    if (!user) return send(res, 401, 'Signed out');
    return readBody(req, 3 * 1024 * 1024, (text) => {
      let data;
      try { data = JSON.parse(text); } catch { return send(res, 400, 'Not a saved game'); }
      if (!data || typeof data !== 'object' || !Array.isArray(data.blobs)) return send(res, 400, 'Not a saved game');
      const file = path.join(SAVES, user.id + '.json');
      try {
        const old = JSON.parse(fs.readFileSync(file, 'utf8'));
        // never let an older copy (say, from another device) overwrite a newer one
        // (a save stamped in the future came from a phone with its clock wound forward, so it doesn't count as newer)
        const oldAt = (old.savedAt || 0) > Date.now() + 5 * 60 * 1000 ? 0 : (old.savedAt || 0);
        if (oldAt > (data.savedAt || 0)) return send(res, 409, 'A newer save is already here');
        fs.copyFileSync(file, file + '.bak'); // the previous save, just in case
      } catch {}
      writeAtomic(file, text);
      send(res, 204, '', { 'X-Server-Time': String(Date.now()) });
    });
  }

  // ---- tester analytics: play events, feedback notes and the /admin dashboard ----
  if (url.pathname.startsWith('/api/events') || url.pathname.startsWith('/api/feedback') || url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
    if (trackHandler(req, res, url, url.pathname.startsWith('/api/') ? userFromCookie(req) : null, ip)) return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  // Icons and the app manifest are public so phones can show them on the home screen before sign-in.
  const pub = PUBLIC_FILES[url.pathname];
  if (pub && req.method === 'GET') return send(res, 200, pub.body, { 'Content-Type': pub.type, 'Cache-Control': 'public, max-age=86400' });
  if (url.pathname === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain' });
  if (url.pathname !== '/' && url.pathname !== '/index.html') return send(res, 302, '', { Location: '/' });

  const user = userFromCookie(req);
  if (!user) return send(res, 200, loginPage(''), HTML);
  send(res, 200, req.method === 'HEAD' ? '' : gameFor(user), HTML);
});

server.listen(PORT, '127.0.0.1', () => console.log(`Pocket Blobs test server on 127.0.0.1:${PORT}`));
