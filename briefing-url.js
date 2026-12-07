#!/usr/bin/env node
// ── Daily Briefing links ──────────────────────────────────────────────────────
// Each LeadFlow user can have a "📰 Daily Briefing" link under their name in the left menu.
// The link points at that user's own private Claude artifact (built from their own Outlook)
// and is stored in their users.signature JSON as `briefingUrl`. LeadFlow only ever sends a
// user their own record (/api/signature), so nobody sees anyone else's link.
//
// Users can set their own link in ⚙ Account & Users → Daily Briefing. Admins set it for
// someone else from the LeadFlow folder:
//   node briefing-url.js list                         who has a link
//   node briefing-url.js set <username> <https://claude.ai/...>
//   node briefing-url.js clear <username>
// Takes effect the next time that user loads LeadFlow (no server restart).
// Env: LEADFLOW_DB_PATH (default ./leadflow.db).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.LEADFLOW_DB_PATH || path.join(__dirname, 'leadflow.db');
const URL_RE = /^https:\/\/claude\.ai\/[^\s"'<>]+$/;
const die = msg => { process.stderr.write(msg + '\n'); process.exit(1); };

if (!fs.existsSync(DB_PATH)) die(`LeadFlow DB not found: ${DB_PATH}`);
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 5000');

const readSig = u => { try { return JSON.parse(u.signature || '{}') || {}; } catch { return {}; } };
function getUser(name) {
  const u = db.prepare('SELECT username, signature FROM users WHERE username=?').get(String(name || ''));
  if (!u) die(`No LeadFlow user "${name}". Users: ${db.prepare('SELECT username FROM users').all().map(r => r.username).join(', ')}`);
  return u;
}
function write(u, url) {
  const sig = readSig(u);
  if (url) sig.briefingUrl = url; else delete sig.briefingUrl;
  db.prepare('UPDATE users SET signature=? WHERE username=?').run(JSON.stringify(sig), u.username);
}

const [cmd, user, url] = process.argv.slice(2);
switch (cmd) {
  case 'list':
    for (const u of db.prepare('SELECT username, role, signature FROM users ORDER BY username').all())
      console.log(`${u.username} (${u.role}): ${readSig(u).briefingUrl || '— not set up'}`);
    break;
  case 'set': {
    const u = getUser(user);
    if (!URL_RE.test(url || '')) die('The link must start with https://claude.ai/');
    write(u, url);
    console.log(`Daily Briefing link set for ${u.username}: ${url}`);
    break;
  }
  case 'clear': { const u = getUser(user); write(u, ''); console.log(`Daily Briefing link removed for ${u.username}`); break; }
  default: die('Usage: node briefing-url.js list | set <username> <https://claude.ai/...> | clear <username>');
}
db.close();
