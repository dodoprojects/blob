'use strict';
// Admin commands, run on the server:
//   sudo -u blobapp node /srv/blob/manage.js set-password     choose the testers' password (signs everyone out)
//   sudo -u blobapp node /srv/blob/manage.js sign-out-all     sign every tester out, keeping the password

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { hashPassword, newSecret } = require('./auth');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });

function askHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const cmd = process.argv[2];
  if (cmd === 'set-password') {
    const a = await askHidden('New tester password: ');
    if (a.length < 6) { console.log('Please use at least 6 characters.'); process.exit(1); }
    const b = await askHidden('Type it again: ');
    if (a !== b) { console.log('Those didn’t match. Nothing changed.'); process.exit(1); }
    fs.writeFileSync(path.join(DATA, 'password'), hashPassword(a) + '\n', { mode: 0o600 });
    newSecret(DATA);
    console.log('Password saved. Anyone already signed in will need the new password.');
  } else if (cmd === 'sign-out-all') {
    newSecret(DATA);
    console.log('Everyone has been signed out.');
  } else {
    console.log('Commands:\n  set-password    choose the testers’ password\n  sign-out-all    sign every tester out');
  }
})();
