'use strict';
// Admin commands, run on the server:
//   sudo -u blobapp node /srv/blob/manage.js set-password     choose the testers' password (signs everyone out)
//   sudo -u blobapp node /srv/blob/manage.js sign-out-all     sign every tester out, keeping the password
//   sudo -u blobapp node /srv/blob/manage.js list-testers     who has played, and when they last saved
//   sudo -u blobapp node /srv/blob/manage.js reset-pin NAME   forget a tester's PIN (they choose a new one next time)
//   sudo -u blobapp node /srv/blob/manage.js set-admin-password  the password for the /admin analytics dashboard

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { hashPassword, newSecret } = require('./auth');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const readUsers = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8')); } catch { return {}; } };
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
  } else if (cmd === 'set-admin-password') {
    const a = await askHidden('New admin password (for the /admin dashboard): ');
    if (a.length < 8) { console.log('Please use at least 8 characters.'); process.exit(1); }
    const b = await askHidden('Type it again: ');
    if (a !== b) { console.log('Those didn’t match. Nothing changed.'); process.exit(1); }
    fs.writeFileSync(path.join(DATA, 'admin_password'), hashPassword(a) + '\n', { mode: 0o600 });
    console.log('Admin password saved. Open https://blob.dodoprojects.co.uk/admin and sign in with any username and this password.');
  } else if (cmd === 'sign-out-all') {
    newSecret(DATA);
    console.log('Everyone has been signed out.');
  } else if (cmd === 'list-testers') {
    const users = readUsers();
    const rows = Object.entries(users).map(([id, u]) => {
      let last = 'never saved';
      try { last = fs.statSync(path.join(DATA, 'saves', id + '.json')).mtime.toISOString().slice(0, 16).replace('T', ' '); } catch {}
      return `  ${u.name.padEnd(22)} last save ${last}`;
    });
    console.log(rows.length ? rows.join('\n') : 'No testers yet.');
  } else if (cmd === 'reset-pin') {
    const name = process.argv.slice(3).join(' ').trim().toLowerCase();
    const users = readUsers(); const id = Object.keys(users).find(k => users[k].name.toLowerCase() === name);
    if (!id) { console.log('No tester with that name.'); process.exit(1); }
    delete users[id].pin; users[id].pinReset = true;
    fs.writeFileSync(path.join(DATA, 'users.json'), JSON.stringify(users, null, 1), { mode: 0o600 });
    console.log(`${users[id].name} can now sign in with any new PIN. Their saved game is kept.`);
  } else {
    console.log('Commands:\n  set-password        choose the testers’ password\n  sign-out-all        sign every tester out\n  list-testers        who has played\n  reset-pin NAME      let a tester choose a new PIN\n  set-admin-password  the password for the /admin dashboard');
  }
})();
