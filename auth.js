'use strict';
// The shared tester password is never stored as typed. We keep a scrambled version
// (a "hash") made with scrypt, which is slow on purpose so it's hard to crack.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const N = 32768, R = 8, P = 1, KEYLEN = 32;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return `scrypt$${N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function checkPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const salt = Buffer.from(parts[2], 'base64');
  const want = Buffer.from(parts[3], 'base64');
  const got = crypto.scryptSync(String(password), salt, want.length, { N: n, r: R, p: P, maxmem: 128 * n * R * 2 });
  return crypto.timingSafeEqual(got, want);
}

// The secret that signs testers' "you're in" cookies. Making a new one signs everyone out.
let cached = null, cachedAt = 0;
function loadSecret(dir) {
  if (cached && Date.now() - cachedAt < 5000) return cached;
  const file = path.join(dir, 'secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  cached = fs.readFileSync(file, 'utf8').trim(); cachedAt = Date.now();
  return cached;
}
function newSecret(dir) {
  fs.writeFileSync(path.join(dir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  cached = null;
}

module.exports = { hashPassword, checkPassword, loadSecret, newSecret };
