'use strict';
// Tester analytics: what testers do in the game, and the feedback they send.
// The game posts small batches of events (sessions, screens, actions) to /api/events,
// and notes to /api/feedback. Everything stays on this server, in data/events and data/feedback.jsonl.
// The dashboard is at /admin, behind its own admin password:
//   sudo -u blobapp node /srv/blob/manage.js set-admin-password

const fs = require('node:fs');
const path = require('node:path');

const MAX_FILE = 25 * 1024 * 1024; // stop recording a tester past 25 MB (far more than a test needs)
const TZ = 'Europe/London';
const GAP = 15 * 60 * 1000;        // a pause this long starts a new session

module.exports = function analytics({ DATA, readUsers, htmlSafe, checkPassword, send, readBody, recent, HTML }) {
  const EVENTS = path.join(DATA, 'events');
  const FEEDBACK = path.join(DATA, 'feedback.jsonl');
  fs.mkdirSync(EVENTS, { recursive: true });

  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  function cleanEvent(e, now) {
    if (!e || typeof e !== 'object') return null;
    const type = clip(e.type, 24).replace(/[^\w.-]/g, '');
    if (!type) return null;
    let d = '';
    try { d = e.d == null ? '' : JSON.stringify(e.d).slice(0, 400); } catch {}
    const t = Number(e.t);
    return { at: now, t: Number.isFinite(t) && Math.abs(t - now) < 7 * 864e5 ? t : now, type, scr: clip(e.scr, 24), s: clip(e.s, 16), d };
  }
  function append(file, lines) {
    try { if (fs.existsSync(file) && fs.statSync(file).size > MAX_FILE) return; } catch {}
    fs.appendFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n', { mode: 0o600 });
  }
  function readEvents(id) {
    try {
      return fs.readFileSync(path.join(EVENTS, id + '.jsonl'), 'utf8').split('\n').filter(Boolean)
        .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  }
  function readSave(id) { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'saves', id + '.json'), 'utf8')); } catch { return null; } }
  function readFeedback() {
    try { return fs.readFileSync(FEEDBACK, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
  }

  // ---------- turning events into a picture of how someone plays ----------
  const fmtDate = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
  const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const hourOf = (ms) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(ms)) % 24;
  const mins = (ms) => ms < 60000 ? '<1 min' : ms < 3600000 ? Math.round(ms / 60000) + ' min' : (ms / 3600000).toFixed(1) + ' h';
  function summarise(evs) {
    evs.sort((a, b) => a.t - b.t);
    const sessions = []; let cur = null;
    for (const e of evs) {
      if (!cur || e.t - cur.end > GAP) { cur = { start: e.t, end: e.t, n: 0, acts: 0 }; sessions.push(cur); }
      cur.end = Math.max(cur.end, e.t); cur.n++; if (e.type === 'act') cur.acts++;
    }
    const played = sessions.reduce((s, x) => s + Math.max(60000, x.end - x.start), 0);
    const hours = new Array(24).fill(0); for (const s of sessions) hours[hourOf(s.start)]++;
    const days = new Set(evs.map(e => dayKey(e.t)));
    const count = (type) => { const m = {}; for (const e of evs) if (e.type === type) { let k = ''; try { const d = JSON.parse(e.d || '{}'); k = d.k || d.n || d.t || ''; } catch {} m[k] = (m[k] || 0) + 1; } return m; };
    return { sessions, played, hours, days: days.size, first: evs[0]?.t, last: evs[evs.length - 1]?.t, acts: count('act'), screens: count('screen'), tabs: count('tab'),
      errors: evs.filter(e => e.type === 'err').length, dex: evs.filter(e => e.type === 'dex').length, merges: evs.filter(e => e.type === 'merge').length, sells: evs.filter(e => e.type === 'sell').length };
  }
  const top = (m, n = 8) => Object.entries(m).filter(([k]) => k).sort((a, b) => b[1] - a[1]).slice(0, n);
  const bars = (arr, label) => { const mx = Math.max(1, ...arr); return `<div class="bars">${arr.map((v, i) => `<span title="${label(i)}: ${v}"><i style="height:${Math.round(v / mx * 100)}%"></i><b>${i % 3 === 0 ? label(i) : ''}</b></span>`).join('')}</div>`; };
  const pills = (m) => top(m).map(([k, v]) => `<span class="pill">${htmlSafe(k)} <b>${v}</b></span>`).join('') || '<span class="muted">nothing yet</span>';

  const CSS = `body{margin:0;background:#1B1740;color:#EDEBFF;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:980px;margin:0 auto;padding:20px}h1{margin:0 0 4px}h2{margin:26px 0 10px;font-size:17px;color:#B9B3E8;text-transform:uppercase;letter-spacing:1px}
  a{color:#6EE7B7}.muted{color:#9C96CC}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
  .card{background:#2A2463;border:3px solid #0E0B24;padding:12px}.big{font-size:26px;font-weight:700}
  table{width:100%;border-collapse:collapse;background:#2A2463;border:3px solid #0E0B24}td,th{padding:8px 10px;border-bottom:1px solid #3A3380;text-align:left;vertical-align:top}th{color:#B9B3E8;font-size:12px;text-transform:uppercase}
  .pill{display:inline-block;background:#3A3380;border-radius:10px;padding:1px 8px;margin:2px;font-size:13px}
  .bars{display:flex;align-items:flex-end;gap:2px;height:70px;padding-bottom:16px;position:relative}.bars span{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;position:relative}
  .bars i{display:block;background:#6EE7B7;min-height:1px}.bars b{position:absolute;bottom:-16px;font-size:10px;color:#9C96CC;font-weight:400}
  .fb{border-left:4px solid #FFD23F}.fb.bug{border-color:#FF9CB0}.fb.idea{border-color:#6EE7B7}`;
  const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

  function dashboard() {
    const users = readUsers(), now = Date.now();
    const rows = Object.entries(users).map(([id, u]) => {
      const evs = readEvents(id), sm = summarise(evs), sv = readSave(id);
      return { id, u, sm, sv, last: sm.last || (sv && sv.savedAt) || 0 };
    }).sort((a, b) => b.last - a.last);
    const activeDays = new Array(14).fill(0).map((_, i) => dayKey(now - (13 - i) * 864e5));
    const perDay = activeDays.map(d => rows.filter(r => readEvents(r.id).some(e => dayKey(e.t) === d)).length);
    const allActs = {}, allScreens = {}; let totalPlayed = 0, totalSessions = 0, errs = 0;
    for (const r of rows) { for (const [k, v] of Object.entries(r.sm.acts)) allActs[k] = (allActs[k] || 0) + v; for (const [k, v] of Object.entries(r.sm.screens)) allScreens[k] = (allScreens[k] || 0) + v; totalPlayed += r.sm.played; totalSessions += r.sm.sessions.length; errs += r.sm.errors; }
    const fb = readFeedback().reverse();
    return page('Pocket Blobs · testers', `
      <h1>Pocket Blobs testers</h1><div class="muted">Times are UK time. Updated ${fmtDate(now)}.</div>
      <div class="grid" style="margin-top:14px">
        <div class="card"><div class="muted">Testers</div><div class="big">${rows.length}</div></div>
        <div class="card"><div class="muted">Played today</div><div class="big">${perDay[13]}</div></div>
        <div class="card"><div class="muted">Sessions</div><div class="big">${totalSessions}</div></div>
        <div class="card"><div class="muted">Time played</div><div class="big">${mins(totalPlayed)}</div></div>
        <div class="card"><div class="muted">Feedback notes</div><div class="big">${fb.length}</div></div>
        <div class="card"><div class="muted">Errors seen</div><div class="big">${errs}</div></div>
      </div>
      <h2>Testers playing each day</h2><div class="card">${bars(perDay, i => activeDays[i].slice(8))}</div>
      <h2>Testers</h2>
      <table><tr><th>Tester</th><th>Last played</th><th>Sessions</th><th>Time</th><th>Days</th><th>Progress</th></tr>
      ${rows.map(r => `<tr><td><a href="/admin/t/${r.id}">${htmlSafe(r.u.name)}</a></td><td>${r.last ? fmtDate(r.last) : '<span class="muted">never</span>'}</td><td>${r.sm.sessions.length}</td><td>${mins(r.sm.played)}</td><td>${r.sm.days}</td>
        <td>${r.sv ? `${(r.sv.blobs || []).length} blobs · ${Object.keys(r.sv.dex || {}).length} found · ${r.sv.coins || 0} coins` : '<span class="muted">no save</span>'}</td></tr>`).join('')}</table>
      <h2>What testers do most</h2><div class="card">${pills(allActs)}</div>
      <h2>Screens opened</h2><div class="card">${pills(allScreens)}</div>
      <h2>Feedback</h2>
      ${fb.length ? fb.slice(0, 60).map(f => `<div class="card fb ${htmlSafe(f.kind || '')}" style="margin-bottom:8px"><b>${htmlSafe(f.name || '?')}</b> <span class="muted">· ${htmlSafe(f.kind || 'note')} · ${fmtDate(f.at)}${f.scr ? ' · on ' + htmlSafe(f.scr) : ''}</span><div style="white-space:pre-wrap;margin-top:4px">${htmlSafe(f.text || '')}</div>${f.state ? `<div class="muted" style="font-size:12px;margin-top:4px">${htmlSafe(f.state)}</div>` : ''}</div>`).join('') : '<div class="card muted">No feedback yet.</div>'}`);
  }

  function testerPage(id) {
    const u = readUsers()[id]; if (!u) return null;
    const evs = readEvents(id), sm = summarise(evs), sv = readSave(id);
    const recentEv = evs.slice(-200).reverse();
    return page('Pocket Blobs · ' + u.name, `
      <a href="/admin">&larr; All testers</a><h1>${htmlSafe(u.name)}</h1>
      <div class="muted">Joined ${u.created ? fmtDate(Date.parse(u.created)) : '?'} · first seen ${sm.first ? fmtDate(sm.first) : 'never'} · last seen ${sm.last ? fmtDate(sm.last) : 'never'}</div>
      <div class="grid" style="margin-top:14px">
        <div class="card"><div class="muted">Sessions</div><div class="big">${sm.sessions.length}</div></div>
        <div class="card"><div class="muted">Time played</div><div class="big">${mins(sm.played)}</div></div>
        <div class="card"><div class="muted">Days played</div><div class="big">${sm.days}</div></div>
        <div class="card"><div class="muted">New Blobdex finds</div><div class="big">${sm.dex}</div></div>
        <div class="card"><div class="muted">Merges / sales</div><div class="big">${sm.merges} / ${sm.sells}</div></div>
        <div class="card"><div class="muted">Errors</div><div class="big">${sm.errors}</div></div>
      </div>
      ${sv ? `<h2>Where they've got to</h2><div class="card">${(sv.blobs || []).length} blobs · ${Object.keys(sv.dex || {}).length} Blobdex kinds · ${sv.coins || 0} coins · ${sv.dust || 0} sparkledust · ${(sv.habitats || []).length} homes · ${Object.keys(sv.badges || {}).length} badges · best tower level ${(sv.tower && sv.tower.best) || 0} · ${(sv.race && sv.race.runs) || 0} races</div>` : ''}
      <h2>When they play (session starts by hour)</h2><div class="card">${bars(sm.hours, i => String(i).padStart(2, '0'))}</div>
      <h2>What they do</h2><div class="card">${pills(sm.acts)}</div>
      <h2>Screens they open</h2><div class="card">${pills(sm.screens)}</div>
      <h2>Sessions</h2><table><tr><th>Started</th><th>Length</th><th>Actions</th></tr>${sm.sessions.slice(-30).reverse().map(s => `<tr><td>${fmtDate(s.start)}</td><td>${mins(Math.max(60000, s.end - s.start))}</td><td>${s.acts}</td></tr>`).join('')}</table>
      <h2>Latest activity</h2><table><tr><th>When</th><th>What</th><th>Details</th></tr>${recentEv.map(e => `<tr><td>${fmtDate(e.t)}</td><td>${htmlSafe(e.type)}${e.scr ? ` <span class="muted">(${htmlSafe(e.scr)})</span>` : ''}</td><td class="muted" style="font-size:13px">${htmlSafe(e.d || '')}</td></tr>`).join('')}</table>`);
  }

  // ---------- admin sign-in: its own password, separate from the testers' ----------
  function isAdmin(req, ip) {
    let stored = ''; try { stored = fs.readFileSync(path.join(DATA, 'admin_password'), 'utf8').trim(); } catch {}
    if (!stored) return 'unset';
    const m = /^Basic (.+)$/.exec(req.headers.authorization || ''); if (!m) return false;
    const pw = Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':');
    if (checkPassword(pw, stored)) return true;
    recent(ip).push(Date.now()); return false;
  }

  // returns true when it handled the request
  return function handle(req, res, url, user, ip) {
    if (url.pathname === '/api/events' && req.method === 'POST') {
      if (!user) { send(res, 401, 'Signed out'); return true; }
      readBody(req, 64 * 1024, (text) => {
        let body; try { body = JSON.parse(text); } catch { return send(res, 400, 'Bad events'); }
        const now = Date.now(); const list = (Array.isArray(body && body.events) ? body.events : []).slice(0, 300).map(e => cleanEvent(e, now)).filter(Boolean);
        if (list.length) append(path.join(EVENTS, user.id + '.jsonl'), list);
        send(res, 204, '');
      });
      return true;
    }
    if (url.pathname === '/api/feedback' && req.method === 'POST') {
      if (!user) { send(res, 401, 'Signed out'); return true; }
      readBody(req, 16 * 1024, (text) => {
        let b; try { b = JSON.parse(text); } catch { return send(res, 400, 'Bad feedback'); }
        const note = clip(b && b.text, 2000).trim(); if (!note) return send(res, 400, 'Empty');
        append(FEEDBACK, [{ at: Date.now(), id: user.id, name: user.name, kind: clip(b.kind, 12).replace(/[^\w]/g, ''), scr: clip(b.scr, 24), text: note, state: clip(b.state, 300) }]);
        console.log('Feedback from ' + user.name);
        send(res, 204, '');
      });
      return true;
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      if (recent(ip).length >= 8) { send(res, 429, 'Too many tries. Please wait a few minutes.'); return true; }
      const ok = isAdmin(req, ip);
      if (ok === 'unset') { send(res, 503, 'Set the admin password first: sudo -u blobapp node /srv/blob/manage.js set-admin-password', { 'Content-Type': 'text/plain; charset=utf-8' }); return true; }
      if (!ok) { send(res, 401, 'Admin password needed', { 'WWW-Authenticate': 'Basic realm="Pocket Blobs admin", charset="UTF-8"', 'Content-Type': 'text/plain' }); return true; }
      if (url.pathname === '/admin') { send(res, 200, dashboard(), HTML); return true; }
      const m = /^\/admin\/t\/([0-9a-f]{20})$/.exec(url.pathname);
      const html = m && testerPage(m[1]);
      if (html) send(res, 200, html, HTML); else send(res, 302, '', { Location: '/admin' });
      return true;
    }
    return false;
  };
};
