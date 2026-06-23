const XLSX = require('xlsx');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');

const FILE = 'C:\\Users\\BlairBass\\OneDrive - Redhawk Digital Solutions LLC\\Lead Generation\\LinkedIn Connections.xlsx';
const DB_FILE = path.join(__dirname, 'leadflow.db');

const wb = XLSX.readFile(FILE);
const ws = wb.Sheets[wb.SheetNames[0]];
const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '' });

// Row 0 is actually the real header row (LinkedIn puts a "Notes:" preamble line)
const headerRow = rawRows[0];
const dataRows  = rawRows.slice(1);

// Map column keys to friendly names using the real header row
const colFirst    = 'Notes:';
const colLast     = '__EMPTY';
const colUrl      = '__EMPTY_1';
const colEmail    = '__EMPTY_2';
const colCompany  = '__EMPTY_3';
const colPosition = '__EMPTY_4';

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode=WAL');

// Load existing keys to avoid duplicates
const existing = db.prepare("SELECT data FROM research WHERE module='contacts'").all()
  .map(r => { try { return JSON.parse(r.data); } catch { return {}; } });
const seen = new Set(existing.map(i =>
  `${(i.contactName||'').toLowerCase().trim()}|${(i.company||'').toLowerCase().trim()}`
));

const insert = db.prepare("INSERT OR IGNORE INTO research (id, module, data) VALUES (?, 'contacts', ?)");
const today  = new Date().toISOString().slice(0, 10);

let added = 0, skipped = 0;

for (const row of dataRows) {
  const firstName   = String(row[colFirst]    || '').trim();
  const lastName    = String(row[colLast]     || '').trim();
  const contactName = `${firstName} ${lastName}`.trim();
  const company     = String(row[colCompany]  || '').trim();
  const title       = String(row[colPosition] || '').trim();
  const linkedInUrl = String(row[colUrl]      || '').trim();
  const email       = String(row[colEmail]    || '').trim();

  if (!contactName || contactName.length < 3) { skipped++; continue; }

  const key = `${contactName.toLowerCase()}|${company.toLowerCase()}`;
  if (seen.has(key)) { skipped++; continue; }
  seen.add(key);

  const id = `blair-li-${crypto.randomBytes(4).toString('hex')}-${Date.now().toString(36)}`;
  const contact = {
    id,
    contactName,
    company:    company  || 'Unknown',
    title:      title    || 'Unknown',
    email,
    linkedInUrl,
    sector:     'Commercial',
    industry:   'Unknown',
    geography:  'US',
    currentPlatform: 'Unknown',
    recommendedServiceLine: 'Business Transformation',
    opportunityScore: 4,
    signals: [
      'LinkedIn Connection',
      title    ? `Title: ${title}`   : 'Connected',
      company  ? `Company: ${company}` : '',
    ].filter(Boolean),
    primarySignal: title ? `${title} at ${company}` : `LinkedIn connection at ${company}`,
    urgencyIndicators: 'LinkedIn Connection',
    painPoints: '',
    source:     `${today} - Blair LinkedIn Import`,
    status:     'New',
    owner:      'Blair',
    assignedTo: 'Blair',
  };

  insert.run(id, JSON.stringify(contact));
  added++;
}

db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();

const total = existing.length + added;
console.log(`\nDone!`);
console.log(`  Added:   ${added}`);
console.log(`  Skipped (duplicates): ${skipped}`);
console.log(`  Total contacts in DB: ${total}`);
