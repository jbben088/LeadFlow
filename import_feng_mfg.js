// Import FENG MFG Members RTF into LeadFlow contacts research
// Usage: node import_feng_mfg.js "/path/to/FENG MFG Members 20260629.rtf"

const fs   = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const RTF_FILE = process.argv[2];
const DB_FILE  = process.argv[3] || path.join(__dirname, 'leadflow.db');

if (!RTF_FILE) { console.error('Usage: node import_feng_mfg.js <rtf-file> [db-file]'); process.exit(1); }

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

function parseContact(block) {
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
  const linkedInUrl = linkedInLine ? (linkedInLine.match(/https?:\/\/[^\s]+/i)||[''])[0] : '';

  const workLine = get('Work:');
  let title = '', company = '';
  if (workLine) {
    const parts = workLine.split(',');
    title   = parts[0].trim();
    company = parts.slice(1).join(',').trim();
    if (!company) {
      const workLine2 = lines.filter(l => l.startsWith('Work:')).find((l, i) => i > 0);
      if (workLine2) company = workLine2.replace('Work:', '').trim();
    }
  }

  const emailLine = lines.find(l => l.startsWith('E-Mail:'));
  const emailMatch = emailLine ? emailLine.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i) : null;
  const email = emailMatch ? emailMatch[0] : '';

  const workPhoneLine = lines.find(l => l.startsWith('Work #:'));
  const cellPhoneLine = lines.find(l => l.startsWith('Cell Phone #:'));
  const phoneMatch = (workPhoneLine || cellPhoneLine || '').match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
  const phone = phoneMatch ? phoneMatch[0] : '';

  const stateMatch = block.match(/,\s*([A-Z]{2}),\s*\d{5}/);
  const intl  = block.includes('United Arab Emirates') || block.includes('Lebanon') || block.includes('Canada') || block.includes('UK') || block.includes('Australia');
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
    industry:  'Manufacturing',
    geography,
    currentPlatform: 'Unknown',
    recommendedServiceLine: 'Business Transformation',
    opportunityScore: memberStatus === 'Active' ? 5 : 3,
    signals: ['FENG MFG Member', 'Finance Executive', memberStatus === 'Active' ? 'Active Member' : 'Alumni'],
    primarySignal: `${title || 'Finance executive'} with Manufacturing background — FENG member`,
    urgencyIndicators: 'FENG Manufacturing Network Member',
    painPoints: notesText ? `Career background: ${notesText.slice(0, 300)}` : 'FENG Manufacturing member — finance/executive background.',
    notes: `SIGs: ${sigLine || 'Manufacturing'}. ${notesText ? 'Career: ' + notesText.slice(0, 200) : ''}`.trim(),
    linkedInUrl,
    email,
    phone,
    memberStatus,
    source: `${today} - FENG MFG Import`,
    status: 'New',
    owner: 'David',
    assignedTo: 'David',
  };
}

(function main() {
  console.log(`Reading ${RTF_FILE}…`);
  let raw;
  try { raw = fs.readFileSync(RTF_FILE, 'latin1'); }
  catch(e) { console.error('Cannot read RTF file:', e.message); process.exit(1); }

  const rawSeparator = '\x5cline ------';
  const rawBlocks = raw.split(rawSeparator).slice(1);

  console.log(`Found ${rawBlocks.length} raw contact blocks — stripping RTF…`);

  const blocks = rawBlocks
    .map(b => rtfToText(b).trim())
    .filter(b => b.length > 30);

  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode=WAL');

  const existing = db.prepare("SELECT data FROM research WHERE module='contacts'").all()
    .map(r => { try { return JSON.parse(r.data); } catch { return {}; } });
  const existingKeys = new Set(existing.map(i => `${(i.contactName||'').toLowerCase().trim()}|${(i.company||'').toLowerCase().trim()}`));

  const insert = db.prepare("INSERT INTO research (id, module, data) VALUES (?, 'contacts', ?)");

  let added = 0, skipped = 0, failed = 0;

  for (let i = 0; i < blocks.length; i++) {
    try {
      const contact = parseContact(blocks[i]);
      if (!contact) { failed++; continue; }

      const key = `${contact.contactName.toLowerCase().trim()}|${contact.company.toLowerCase().trim()}`;
      if (existingKeys.has(key)) { skipped++; continue; }

      existingKeys.add(key);
      const id = `feng-mfg-${Date.now()}-${i}`;
      insert.run(id, JSON.stringify({ ...contact, id }));
      added++;

      if (added % 200 === 0) console.log(`  Imported ${added} contacts…`);
    } catch(e) {
      failed++;
    }
  }

  console.log(`\nDone!`);
  console.log(`  Added:   ${added}`);
  console.log(`  Skipped (duplicates): ${skipped}`);
  console.log(`  Failed to parse:      ${failed}`);
  db.close();
})();
