'use strict';
// Pocket Blobs test server: serves the game to testers who know the shared password.
// No packages needed, just Node.
//
// The password is stored scrambled (scrypt) in data/password. Set it with:
//   sudo -u blobapp node /srv/blob/manage.js set-password

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3004);
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const GAME = path.join(__dirname, 'public', 'index.html');
const COOKIE = 'blob_pass';
const COOKIE_DAYS = 30;

fs.mkdirSync(DATA, { recursive: true });
const { checkPassword, loadSecret } = require('./auth');

// The game file is read once at start-up (it's ~2 MB) and kept compressed in memory.
const zlib = require('node:zlib');
const gameRaw = fs.readFileSync(GAME);
const gameGz = zlib.gzipSync(gameRaw, { level: 9 });
const gameTag = '"' + crypto.createHash('sha1').update(gameRaw).digest('hex').slice(0, 16) + '"';

// A tester's cookie is a signature made with the server's secret. Changing the password
// makes a new secret, which signs everyone out.
function sign(secret, expires) {
  return expires + '.' + crypto.createHmac('sha256', secret).update('blob:' + expires).digest('base64url');
}
function validCookie(req) {
  const secret = loadSecret(DATA);
  if (!secret) return false;
  const m = /(?:^|;\s*)blob_pass=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp] = m[1].split('.');
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(secret, exp)), got = Buffer.from(m[1]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// Slow down password guessing: 8 tries per 10 minutes per address.
const tries = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (tries.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  tries.set(ip, list);
  return list.length >= 8;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of tries) if (!l.some(t => now - t < 600000)) tries.delete(ip); }, 600000).unref();

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};

function loginPage(message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Pocket Blobs · testers</title>
<style>
  html,body{margin:0;height:100%;background:#1B1740;color:#EDEBFF;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  main{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
  form{width:100%;max-width:340px;background:#2A2463;border:4px solid #0E0B24;box-shadow:0 6px 0 #0E0B24;padding:26px 22px;display:flex;flex-direction:column;gap:14px;image-rendering:pixelated}
  h1{margin:0;font-size:22px;letter-spacing:.5px}
  p{margin:0;color:#B9B3E8;font-size:15px;line-height:1.4}
  label{font-size:13px;color:#B9B3E8;text-transform:uppercase;letter-spacing:1px}
  input{font-size:18px;padding:12px;border:3px solid #0E0B24;background:#EDEBFF;color:#14102A;border-radius:0}
  input:focus{outline:3px solid #6EE7B7;outline-offset:0}
  button{font-size:16px;font-weight:700;padding:13px;border:3px solid #0E0B24;background:#6EE7B7;color:#0B2A1F;cursor:pointer;box-shadow:0 4px 0 #0E0B24}
  button:active{transform:translateY(2px);box-shadow:0 2px 0 #0E0B24}
  .err{color:#FF9CB0;font-size:14px;min-height:1em}
</style></head><body><main>
<form method="post" action="/login" autocomplete="off">
  <h1>Pocket Blobs</h1>
  <p>This is a private test. Enter the password you were given.</p>
  <label for="pw">Password</label>
  <input id="pw" name="password" type="password" required autofocus>
  <div class="err" role="alert">${message || ''}</div>
  <button type="submit">Play</button>
</form></main></body></html>`;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (req.method === 'POST' && url.pathname === '/login') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      if (tooMany(ip)) return send(res, 429, loginPage('Too many tries. Please wait a few minutes.'), { 'Content-Type': 'text/html; charset=utf-8' });
      const password = new URLSearchParams(body).get('password') || '';
      const stored = fs.existsSync(path.join(DATA, 'password')) ? fs.readFileSync(path.join(DATA, 'password'), 'utf8').trim() : '';
      if (!stored) return send(res, 503, loginPage('The password hasn’t been set up yet.'), { 'Content-Type': 'text/html; charset=utf-8' });
      if (!checkPassword(password, stored)) {
        tries.get(ip)?.push(Date.now()) ?? tries.set(ip, [Date.now()]);
        return send(res, 401, loginPage('That password isn’t right.'), { 'Content-Type': 'text/html; charset=utf-8' });
      }
      const expires = String(Date.now() + COOKIE_DAYS * 864e5);
      const cookie = `${COOKIE}=${sign(loadSecret(DATA), expires)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
      send(res, 303, '', { Location: '/', 'Set-Cookie': cookie });
    });
    return;
  }

  if (url.pathname === '/logout') {
    return send(res, 303, '', { Location: '/', 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  if (url.pathname === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain' });

  if (url.pathname !== '/' && url.pathname !== '/index.html') return send(res, 302, '', { Location: '/' });

  if (!validCookie(req)) return send(res, 200, loginPage(''), { 'Content-Type': 'text/html; charset=utf-8' });

  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (req.headers['if-none-match'] === gameTag) return send(res, 304, '', { ETag: gameTag, 'Cache-Control': 'private, no-cache' });
  send(res, 200, req.method === 'HEAD' ? '' : (gz ? gameGz : gameRaw), {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-cache',
    ETag: gameTag,
    Vary: 'Accept-Encoding, Cookie',
    ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`Pocket Blobs test server on 127.0.0.1:${PORT}`));
