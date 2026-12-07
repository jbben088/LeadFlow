#!/usr/bin/env node
// ── Card review: morning clean-up for business-card scans ─────────────────────
// Cards scanned on the phone are read with on-device OCR (a best guess) and saved with
// `cardReviewPending: true`. Each morning a Claude Code session on the laptop runs this script:
// it looks at each card photo, corrects the fields, writes the personalized follow-up draft, and
// clears the flag. No Claude API call is made by LeadFlow or by this script.
//
// Usage (from the LeadFlow folder):
//   node card-review.js list                       JSON array of leads waiting for review
//   node card-review.js update <leadId> '<json>'   patch fields and/or the follow-up draft
//   node card-review.js update <leadId> -          same, JSON read from stdin
//   node card-review.js done <leadId>              mark the card reviewed (clears the flag)
//   node card-review.js backup                     consistent copy of the DB into backups/
//
// update JSON keys (all optional):
//   name, title, company (or org), email, phone, mobile, address, website, linkedIn, whereMet
//   followUpEmail: { subject, body }   replaces the draft (or creates it, with the usual activity)
//   note: "text"                       appended to the lead as a new note
//   done: true                         also clears the review flag (same as the done command)
//
// Env: LEADFLOW_DB_PATH (default ./leadflow.db), LEADFLOW_SCAN_DIR (default ./card-scans).
// Writes touch one lead row each (UPDATE ... WHERE id=?). Records are never deleted.
// Open LeadFlow tabs hold their own copy of the leads: refresh them after a review, or a stale tab
// can save its old copy back over the corrections.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { templateEmail, attachDraft } = require('./followup-email');
const { ownerForUser } = require('./lead-owner');

const DB_PATH = process.env.LEADFLOW_DB_PATH || path.join(__dirname, 'leadflow.db');
const SCAN_DIR = process.env.LEADFLOW_SCAN_DIR || path.join(__dirname, 'card-scans');
const EDITABLE = { name: 'name', title: 'title', company: 'org', org: 'org', email: 'email', phone: 'phone', mobile: 'mobile',
  address: 'address', website: 'website', linkedIn: 'linkedIn', whereMet: 'whereMet', owner: 'owner' };
const REVIEWER = 'card-review (Claude Code)';

const die = (msg, code = 1) => { process.stderr.write(msg + '\n'); process.exit(code); };
const out = v => process.stdout.write(JSON.stringify(v, null, 2) + '\n');

if (!fs.existsSync(DB_PATH)) die(`LeadFlow DB not found: ${DB_PATH}`);
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 5000');

function getLead(id) {
  const row = db.prepare('SELECT data FROM leads WHERE id=?').get(String(id || ''));
  if (!row) die(`Lead not found: ${id}`);
  return JSON.parse(row.data);
}
const saveLead = d => db.prepare('UPDATE leads SET data=? WHERE id=?').run(JSON.stringify(d), d.id);
const photoPath = d => d.cardImage ? path.join(SCAN_DIR, d.cardImage) : null;

// Who scanned the card: stored on newer scans; older ones only say "…scan by <login>." in the first note.
const scannedBy = d => d.createdBy || (d.notes && d.notes[0] && (/by (\S+)\.$/.exec(d.notes[0].text) || [])[1]) || '';

function summary(d) {
  const photo = photoPath(d);
  return {
    id: d.id, createdAt: d.createdAt, createdBy: scannedBy(d), owner: d.owner || '',
    photo, photoExists: !!(photo && fs.existsSync(photo)),
    fields: { name: d.name || '', title: d.title || '', company: d.org || '', email: d.email || '', phone: d.phone || '', mobile: d.mobile || '',
      address: d.address || '', website: d.website || '', linkedIn: d.linkedIn || '' },
    whereMet: d.whereMet || '', notes: d.cardScanNotes || '', source: d.source,
    ocrText: d.ocrText || '', ocrParsed: d.cardParsed || null,
    followUpEmail: d.followUpEmail ? { subject: d.followUpEmail.subject, body: d.followUpEmail.body, method: d.followUpEmail.method, editedByUser: !!d.followUpEmail.editedByUser } : null,
  };
}

function backup() {
  const dir = path.join(path.dirname(DB_PATH), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.join(dir, `leadflow-pre-card-review-${ts}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

function markDone(d, nowIso) {
  d.cardReviewPending = false;
  d.cardReviewedAt = nowIso;
  if (!d.owner && !d.assignedTo) d.owner = ownerForUser(db, scannedBy(d));   // the person who scanned it
  d.labels = (d.labels || []).filter(l => l !== 'card-review');
  if (d.followUpEmail) delete d.followUpEmail.awaitingReview;
}

function update(id, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) die('update needs a JSON object');
  const unknown = Object.keys(patch).filter(k => !(k in EDITABLE) && !['followUpEmail', 'note', 'done'].includes(k));
  if (unknown.length) die(`Unknown keys: ${unknown.join(', ')}`);
  const d = getLead(id);
  const nowIso = new Date().toISOString();
  const changed = [];
  for (const [k, field] of Object.entries(EDITABLE)) {
    if (!(k in patch)) continue;
    const v = String(patch[k] ?? '').trim().slice(0, 500);
    if ((d[field] || '') !== v) { changed.push(`${field}: "${d[field] || ''}" → "${v}"`); d[field] = v; }
  }
  if ('whereMet' in patch && d.whereMet && /^Follow up(: met at .*| after meeting)$/.test(d.nextAction || '')) d.nextAction = `Follow up: met at ${d.whereMet}`;
  if (!d.phone && d.mobile) d.phone = d.mobile;
  if (patch.followUpEmail) {
    const { subject, body } = patch.followUpEmail;
    if (typeof subject !== 'string' || typeof body !== 'string' || !body.trim()) die('followUpEmail needs subject and body strings');
    if (d.followUpEmail && d.followUpEmail.editedByUser && !patch.followUpEmail.overwriteUserEdit)
      die('Blair already edited this draft on the phone or in LeadFlow; pass followUpEmail.overwriteUserEdit: true to replace it.');
    const draft = { subject: subject.slice(0, 200), body: body.slice(0, 6000), method: 'claude-code' };
    if (d.followUpEmail) Object.assign(d.followUpEmail, draft, { updatedAt: nowIso, updatedBy: REVIEWER });
    else Object.assign(d, attachDraft(d, draft, { by: REVIEWER, nowIso }));
    changed.push('followUpEmail');
  }
  if (typeof patch.note === 'string' && patch.note.trim()) {
    d.notes = [...(d.notes || []), { id: `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, text: patch.note.trim().slice(0, 4000), createdAt: nowIso }];
    changed.push('note');
  }
  if (patch.done) { markDone(d, nowIso); changed.push('review done'); }
  d.updatedAt = nowIso;
  saveLead(d);
  out({ ok: true, id: d.id, name: d.name, changed, pending: !!d.cardReviewPending });
}

const [cmd, id, arg] = process.argv.slice(2);
switch (cmd) {
  case 'list': {
    const rows = db.prepare('SELECT data FROM leads').all().map(r => JSON.parse(r.data)).filter(d => d.cardReviewPending);
    rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    out(rows.map(summary));
    break;
  }
  case 'show': out(summary(getLead(id))); break;
  case 'update': {
    if (!id) die('Usage: node card-review.js update <leadId> \'<json>\' | -');
    const raw = arg === '-' || arg === undefined ? fs.readFileSync(0, 'utf8') : arg;
    let patch; try { patch = JSON.parse(raw); } catch (e) { die('Invalid JSON: ' + e.message); }
    update(id, patch);
    break;
  }
  case 'done': {
    const d = getLead(id); const nowIso = new Date().toISOString();
    markDone(d, nowIso); d.updatedAt = nowIso; saveLead(d);
    out({ ok: true, id: d.id, name: d.name, pending: false });
    break;
  }
  case 'backup': out({ ok: true, backup: backup() }); break;
  // Template draft for a lead (handy starting point when writing the personalized one).
  case 'template': out(templateEmail(getLead(id))); break;
  default:
    die('Usage: node card-review.js list | show <id> | update <id> \'<json>\'|- | done <id> | template <id> | backup');
}
db.close();
