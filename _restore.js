// LeadFlow data restore script
// Rebuilds leadflow.db from all available source files:
//   - users.json          (admin accounts)
//   - research.json       (25 AI-researched LinkedIn contacts)
//   - FENG A&D Members RTF (1,199 contacts via import_feng.js logic)
//   - LinkedIn Connections CSV
//
// Run: node _restore.js
// Then upload leadflow.db to Azure at /home/leadflow.db

const { DatabaseSync } = require('node:sqlite');
const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_FILE = path.join(__dirname, 'leadflow.db');

// Delete existing empty DB so we start fresh
if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);

const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS leads     (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS research  (id TEXT PRIMARY KEY, module TEXT NOT NULL DEFAULT 'contacts', data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users     (username TEXT PRIMARY KEY COLLATE NOCASE, password_hash TEXT NOT NULL, salt TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions  (token TEXT PRIMARY KEY, username TEXT NOT NULL, role TEXT NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings  (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS api_usage (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, purpose TEXT NOT NULL DEFAULT 'erp_research');
  CREATE INDEX IF NOT EXISTS idx_research_module ON research(module);
  CREATE INDEX IF NOT EXISTS idx_usage_timestamp  ON api_usage(timestamp);
`);

const insertResearch = db.prepare("INSERT OR IGNORE INTO research (id, module, data) VALUES (?, ?, ?)");
const seen = new Set();

function uid() {
  return crypto.randomBytes(6).toString('hex') + Date.now().toString(36);
}

// ── 1. Users ──────────────────────────────────────────────────────────────────
console.log('\n1. Restoring users...');
const usersFile = path.join(__dirname, 'users.json');
if (fs.existsSync(usersFile)) {
  const users = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const insertUser = db.prepare("INSERT OR IGNORE INTO users (username, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?)");
  for (const u of users) {
    insertUser.run(u.username, u.passwordHash, u.salt, u.role || 'admin', u.createdAt || new Date().toISOString());
  }
  console.log(`   Imported ${users.length} user(s)`);
} else {
  console.log('   users.json not found — skipping');
}

// ── 2. AI-Researched LinkedIn contacts (research.json) ────────────────────────
console.log('\n2. Restoring AI-researched contacts (research.json)...');
const researchFile = path.join(__dirname, 'research.json');
if (fs.existsSync(researchFile)) {
  const contacts = JSON.parse(fs.readFileSync(researchFile, 'utf8'));
  let added = 0;
  for (const c of contacts) {
    const id = c.id || uid();
    const key = `${(c.contactName||'').toLowerCase()}|${(c.company||'').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    insertResearch.run(id, 'contacts', JSON.stringify({ ...c, id }));
    added++;
  }
  console.log(`   Imported ${added} contacts`);
} else {
  console.log('   research.json not found — skipping');
}

// ── 3. FENG A&D Members (RTF) ─────────────────────────────────────────────────
console.log('\n3. Importing FENG A&D Members from RTF...');
const RTF_FILE = 'C:\\Claude\\LeadFlow\\FENG A&D Members 20260617.rtf';

function rtfToText(rtf) {
  return rtf
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/\\line\b/g, '\n')
    .replace(/\\par\b/g, '\n')
    .replace(/\\[a-z]+[-]?\d*[ ]?/g, '')
    .replace(/[{}\\]/g, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseFengContact(block) {
  const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;

  const get = (prefix) => {
    for (const l of lines) {
      if (l.toLowerCase().startsWith(prefix.toLowerCase())) return l.slice(prefix.length).trim();
    }
    return '';
  };

  const nameLine = lines[0];
  const nameMatch = nameLine.match(/^(?:Mr\.|Ms\.|Mrs\.|Dr\.)?\s*([^,\(]+?)(?:\s*\([^)]*\))?\s*,?\s*Greeting to use:/i);
  const contactName = nameMatch ? nameMatch[1].trim() : nameLine.replace(/,.*/, '').replace(/^(?:Mr\.|Ms\.|Mrs\.|Dr\.)\s*/i, '').trim();

  const linkedInLine = lines.find(l => l.toLowerCase().includes('linkedin.com/in/'));
  const linkedInUrl  = linkedInLine ? (linkedInLine.match(/https?:\/\/[^\s]+/i)||[''])[0] : '';

  const workLine = get('Work:');
  let title = '', company = '';
  if (workLine) {
    const parts = workLine.split(',');
    title   = parts[0].trim();
    company = parts.slice(1).join(',').trim();
  }

  const emailLine = lines.find(l => l.startsWith('E-Mail:'));
  const emailMatch = emailLine ? emailLine.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i) : null;
  const email = emailMatch ? emailMatch[0] : '';

  const workPhoneLine = lines.find(l => l.startsWith('Work #:'));
  const cellPhoneLine = lines.find(l => l.startsWith('Cell Phone #:'));
  const phoneMatch = (workPhoneLine || cellPhoneLine || '').match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
  const phone = phoneMatch ? phoneMatch[0] : '';

  const stateMatch = block.match(/,\s*([A-Z]{2}),\s*\d{5}/);
  const intl = block.includes('United Arab Emirates') || block.includes('Lebanon') || block.includes('Canada') || block.includes('UK') || block.includes('Australia');
  const geography = intl ? 'International' : 'US';

  const statusLine = lines.find(l => l.includes('Status:'));
  const memberStatus = statusLine ? (statusLine.includes('Active') ? 'Active' : 'Alumni') : 'Unknown';

  const notesIdx = lines.findIndex(l => l.startsWith('Notes:'));
  const notesText = notesIdx >= 0 ? lines[notesIdx].replace('Notes:', '').trim() : '';

  const sigLine = get('SIGs:');

  if (!contactName || contactName.length < 3) return null;

  const today = new Date().toISOString().slice(0, 10);

  return {
    contactName,
    company:   company || 'Unknown',
    title:     title   || 'Financial Executive',
    sector:    'Commercial',
    industry:  'Aerospace & Defense',
    geography,
    currentPlatform: 'Unknown',
    recommendedServiceLine: 'Business Transformation',
    opportunityScore: memberStatus === 'Active' ? 5 : 3,
    signals: ['FENG A&D Member', 'Finance Executive', memberStatus === 'Active' ? 'Active Member' : 'Alumni'],
    primarySignal: `${title || 'Finance executive'} with Aerospace & Defense background — FENG member`,
    urgencyIndicators: 'FENG A&D Network Member',
    painPoints: notesText ? `Career background: ${notesText.slice(0, 300)}` : 'FENG Aerospace & Defense member — finance/executive background.',
    notes: `SIGs: ${sigLine || 'Aerospace & Defense'}. ${notesText ? 'Career: ' + notesText.slice(0, 200) : ''}`.trim(),
    linkedInUrl,
    email,
    phone,
    memberStatus,
    source: `${today} - FENG A&D Import`,
    status: 'New',
    owner: 'David',
    assignedTo: 'David',
  };
}

if (fs.existsSync(RTF_FILE)) {
  const raw = fs.readFileSync(RTF_FILE, 'latin1');
  const rawBlocks = raw.split('\x5cline ------').slice(1);
  const blocks = rawBlocks.map(b => rtfToText(b).trim()).filter(b => b.length > 30);

  let added = 0, skipped = 0;
  for (let i = 0; i < blocks.length; i++) {
    try {
      const c = parseFengContact(blocks[i]);
      if (!c) { skipped++; continue; }
      const key = `${c.contactName.toLowerCase().trim()}|${c.company.toLowerCase().trim()}`;
      if (seen.has(key)) { skipped++; continue; }
      seen.add(key);
      const id = `feng-${Date.now()}-${i}`;
      insertResearch.run(id, 'contacts', JSON.stringify({ ...c, id }));
      added++;
    } catch(e) { skipped++; }
  }
  console.log(`   Added: ${added}  Skipped: ${skipped}`);
} else {
  console.log(`   RTF file not found at ${RTF_FILE} — skipping`);
}

// ── 4. LinkedIn Connections CSV ───────────────────────────────────────────────
console.log('\n4. Importing LinkedIn Connections...');
const CSV_FILE = 'C:\\Claude\\LeadFlow\\Connections.csv';

function parseCSVLine(line) {
  const result = [];
  let current = '', inQuotes = false;
  for (const c of line) {
    if (c === '"') { inQuotes = !inQuotes; }
    else if (c === ',' && !inQuotes) { result.push(current.trim()); current = ''; }
    else { current += c; }
  }
  result.push(current.trim());
  return result;
}

if (fs.existsSync(CSV_FILE)) {
  const raw  = fs.readFileSync(CSV_FILE, 'utf8');
  const lines = raw.split('\n').filter(l => l.trim());
  const headerIdx = lines.findIndex(l => l.startsWith('First Name'));
  if (headerIdx === -1) {
    console.log('   Could not find CSV headers — skipping');
  } else {
    const headers = lines[headerIdx].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
    const rows = lines.slice(headerIdx + 1);
    const today = new Date().toISOString().slice(0, 10);

    let added = 0, skipped = 0;
    for (const row of rows) {
      if (!row.trim()) continue;
      const cols = parseCSVLine(row);
      const get  = (h) => (cols[headers.indexOf(h)] || '').trim();
      const firstName = get('First Name');
      const lastName  = get('Last Name');
      const contactName = `${firstName} ${lastName}`.trim();
      const company  = get('Company');
      const title    = get('Position');
      if (!contactName || contactName.length < 3) { skipped++; continue; }

      const key = `${contactName.toLowerCase()}|${company.toLowerCase()}`;
      if (seen.has(key)) { skipped++; continue; }
      seen.add(key);

      const id = `li-conn-${uid()}`;
      const contact = {
        id, contactName, company: company || 'Unknown', title: title || 'Unknown',
        sector: 'Commercial', industry: 'Unknown', geography: 'US',
        currentPlatform: 'Unknown', recommendedServiceLine: 'Business Transformation',
        opportunityScore: 4,
        signals: ['LinkedIn Connection', title ? `Title: ${title}` : 'Connected'],
        primarySignal: title ? `${title} at ${company}` : `LinkedIn connection at ${company}`,
        urgencyIndicators: 'LinkedIn Connection',
        painPoints: '',
        source: `${today} - LinkedIn Import`,
        status: 'New', owner: 'David', assignedTo: 'David',
      };
      insertResearch.run(id, 'contacts', JSON.stringify(contact));
      added++;
    }
    console.log(`   Added: ${added}  Skipped: ${skipped}`);
  }
} else {
  console.log(`   CSV not found at ${CSV_FILE} — skipping`);
}

// ── Final checkpoint & summary ────────────────────────────────────────────────
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

const totals = db.prepare("SELECT module, COUNT(*) as cnt FROM research GROUP BY module").all();
const userCnt = db.prepare("SELECT COUNT(*) as cnt FROM users").get();
db.close();

console.log('\n=== Restore complete ===');
totals.forEach(r => console.log(` research[${r.module}]: ${r.cnt} records`));
console.log(` users: ${userCnt.cnt}`);
console.log('\nNext step: upload leadflow.db to Azure at /home/leadflow.db');
console.log('Then in Azure App Service console: pm2 restart leadflow  (or restart the app)');
