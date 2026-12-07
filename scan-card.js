// ── Business-card scanner ─────────────────────────────────────────────────────
// Mobile page (/scan) that photographs a business card, reads it ON THE PHONE with Tesseract.js
// OCR (no Claude API call, no credits), lets the user review/edit plus add "Where we met" and
// notes, and saves ONE new lead into Active Leads. Scanned leads are flagged
// `cardReviewPending` so the morning clean-up (card-review.js, run from a Claude Code session on
// the laptop) can correct the OCR against the photo and write the personalized follow-up draft.
// Saves are idempotent on the phone-generated clientId, so a queued scan that is retried after
// the laptop comes back online never creates a duplicate.
const fs   = require('fs');
const path = require('path');
const { templateEmail, attachDraft } = require('./followup-email');
const { ownerForUser } = require('./lead-owner');

const SCAN_DIR = process.env.LEADFLOW_SCAN_DIR || path.join(__dirname, 'card-scans');
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;           // decoded image limit
const FIELDS = ['name', 'title', 'company', 'email', 'phone', 'mobile', 'address', 'website', 'linkedIn'];
const SOURCES_OK = ['LinkedIn','Referral / Warm Intro','Conference / Event','Government / RFP','Cold Email','Cold Call','Partner','TAAD','Blinq','LeadFlow','Other'];
const UNREAD_NAME = 'Card not read: review';

const clean = v => (typeof v === 'string' ? v : '').trim().slice(0, 500);
const uid   = p => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const safeId = s => /^[A-Za-z0-9_-]{6,64}$/.test(s || '') ? s : null;

function decodeImage(image) {
  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/s.exec(image || '');
  if (!m) return null;
  const buf = Buffer.from(m[3], 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  return { mediaType: m[1], ext: m[2] === 'jpeg' ? 'jpg' : m[2], buf };
}

module.exports = function registerScanCard({ R, db, requireAuth, jsonRes, parseBody }) {

  function findDuplicates(f) {
    const email = (f.email || '').toLowerCase();
    const key = `${(f.name || '').toLowerCase()}|${(f.company || '').toLowerCase()}`;
    const hits = [];
    for (const r of db.prepare('SELECT id, data FROM leads').all()) {
      const d = JSON.parse(r.data);
      if ((email && (d.email || '').toLowerCase() === email) || (f.name && `${(d.name || '').toLowerCase()}|${(d.org || '').toLowerCase()}` === key))
        hits.push({ id: d.id, name: d.name, org: d.org, email: d.email, stage: d.stage });
    }
    return hits;
  }

  // Save one scanned contact as a new Active Lead. Fields come from the phone's OCR + the user's
  // edits. A photo with no readable fields still saves (named "Card not read: review") so the
  // morning clean-up can read it from the photo.
  R('POST', '/api/scan-card/save', async (req, res) => {
    const s = requireAuth(req, res); if (!s) return;
    const body = await parseBody(req);
    const clientId = safeId(body.clientId);
    if (!clientId) return jsonRes(res, 400, { ok: false, error: 'Missing clientId' });
    const leadId = `scan-${clientId}`;

    const existing = db.prepare('SELECT data FROM leads WHERE id=?').get(leadId);
    if (existing) { const d = JSON.parse(existing.data); return jsonRes(res, 200, { ok: true, already: true, lead: { id: d.id, name: d.name, org: d.org }, draft: d.followUpEmail || null }); }

    const img = body.image ? decodeImage(body.image) : null;
    if (body.image && !img) return jsonRes(res, 400, { ok: false, error: 'Send a JPEG, PNG or WebP photo under 6 MB.' });
    const f = {}; FIELDS.forEach(k => f[k] = clean((body.fields || {})[k]));
    if (!f.name && !f.email && !f.phone && !img) return jsonRes(res, 400, { ok: false, error: 'Enter at least a name, email or phone.' });
    if (!body.force && (f.name || f.email)) {
      const dups = findDuplicates({ email: f.email, name: f.name, company: f.company });
      if (dups.length) return jsonRes(res, 409, { ok: false, duplicate: true, duplicates: dups, fields: f, error: 'This contact is already in LeadFlow.' });
    }

    const whereMet = clean(body.whereMet);
    const notesText = clean(body.notes).slice(0, 4000);
    const ocrText = (typeof body.ocrText === 'string' ? body.ocrText : '').slice(0, 4000);
    const cardParsed = {}; FIELDS.forEach(k => cardParsed[k] = clean((body.parsed || {})[k]));
    const source = SOURCES_OK.includes(body.source) ? body.source : 'Conference / Event';
    const now = new Date().toISOString();
    let cardImage = '';
    if (img) {
      fs.mkdirSync(SCAN_DIR, { recursive: true });
      cardImage = `${clientId}.${img.ext}`;
      fs.writeFileSync(path.join(SCAN_DIR, cardImage), img.buf);
    }
    // Anything with a photo (OCR is a first guess) or notes (draft to personalize) goes to the morning review.
    const pending = !!(img || notesText);
    const noteLines = [
      whereMet ? `Where met: ${whereMet}` : '',
      notesText,
      [f.mobile && `Mobile: ${f.mobile}`, f.address && `Address: ${f.address}`, f.website && `Website: ${f.website}`].filter(Boolean).join('\n'),
      pending ? 'Card details were read on the phone (OCR) and are waiting for the morning review.' : '',
      `Added from a business-card scan by ${s.username}.`,
    ].filter(Boolean).join('\n\n');

    let lead = {
      id: leadId, name: f.name || f.email || UNREAD_NAME, org: f.company, title: f.title, email: f.email,
      phone: f.phone || f.mobile, mobile: f.mobile, linkedIn: f.linkedIn, website: f.website, address: f.address,
      stage: 'Target', source, sector: 'Commercial', value: null, serviceLine: '', platform: '', industry: '', companySize: '', painPoint: '',
      connectionStrength: 'Warm — mutual connection / known',
      nextAction: whereMet ? `Follow up: met at ${whereMet}` : 'Follow up after meeting',
      followUpDate: /^\d{4}-\d{2}-\d{2}$/.test(body.followUpDate || '') ? body.followUpDate : '', closeDate: '',
      labels: ['commercial', 'warm', 'src-card-scan', ...(pending ? ['card-review'] : [])],
      notes: [{ id: uid('n'), text: noteLines, createdAt: now }],
      activities: [], createdAt: now, updatedAt: now, lastActivity: null,
      sourceModule: 'Card Scan', whereMet, cardImage,
      owner: ownerForUser(db, s.username), createdBy: s.username,
      cardReviewPending: pending, cardScanNotes: notesText, cardParsed, ocrText,
    };
    // Template follow-up draft as a placeholder (no API). The morning clean-up rewrites it with the
    // notes worked in. Drafts stay in LeadFlow; Blair sends them from the lead's Outreach window.
    if (body.draftEmail !== false && lead.email) {
      lead = attachDraft(lead, { ...templateEmail(lead), method: 'template' }, { by: s.username, nowIso: now });
      if (pending) lead.followUpEmail.awaitingReview = true;
    }
    db.prepare('INSERT OR IGNORE INTO leads (id, data) VALUES (?, ?)').run(lead.id, JSON.stringify(lead));
    console.log(`[scan] lead saved: ${lead.name} (${lead.org || 'no company'}) by ${s.username}${pending ? ' [card review pending]' : ''}${lead.followUpEmail ? ' + template draft' : ''}`);
    jsonRes(res, 200, { ok: true, lead: { id: lead.id, name: lead.name, org: lead.org }, draft: lead.followUpEmail || null, reviewPending: pending });
  });

  // Update the saved follow-up email draft on one lead (only that lead's row is touched).
  R('POST', '/api/lead/followup-draft', async (req, res) => {
    if (!requireAuth(req, res)) return;
    const { leadId, subject, body } = await parseBody(req);
    const row = db.prepare('SELECT data FROM leads WHERE id=?').get(String(leadId || ''));
    if (!row) return jsonRes(res, 404, { ok: false, error: 'Lead not found' });
    if (typeof subject !== 'string' || typeof body !== 'string' || !body.trim()) return jsonRes(res, 400, { ok: false, error: 'Subject and body required' });
    const d = JSON.parse(row.data);
    const nowIso = new Date().toISOString();
    d.followUpEmail = { ...(d.followUpEmail || { status: 'draft', createdAt: nowIso }), subject: subject.slice(0, 200), body: body.slice(0, 6000), updatedAt: nowIso, editedByUser: true };
    d.updatedAt = nowIso;
    db.prepare('UPDATE leads SET data=? WHERE id=?').run(JSON.stringify(d), d.id);
    jsonRes(res, 200, { ok: true, draft: d.followUpEmail });
  });

  // Card photo for a lead (signed-in users only).
  R('GET', '/api/card-image', (req, res) => {
    if (!requireAuth(req, res)) return;
    const file = new URL('http://x' + req.url).searchParams.get('file') || '';
    if (!/^[A-Za-z0-9_-]{6,64}\.(jpg|png|webp)$/.test(file)) { res.writeHead(400); return res.end(); }
    fs.readFile(path.join(SCAN_DIR, file), (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': `image/${file.endsWith('jpg') ? 'jpeg' : path.extname(file).slice(1)}`, 'Cache-Control': 'private, max-age=86400' });
      res.end(data);
    });
  });

  // Public static assets for the scanner page (no data in any of them).
  const NM = path.join(__dirname, 'node_modules');
  const JS = 'application/javascript; charset=utf-8';
  const STATIC = {
    '/scan':                 [path.join(__dirname, 'scan', 'scan.html'), 'text/html; charset=utf-8', 'no-cache'],
    '/scan.webmanifest':     [path.join(__dirname, 'scan', 'scan.webmanifest'), 'application/manifest+json', 'no-cache'],
    '/scan-sw.js':           [path.join(__dirname, 'scan', 'scan-sw.js'), JS, 'no-cache'],
    '/scan-icon.svg':        [path.join(__dirname, 'scan', 'scan-icon.svg'), 'image/svg+xml', 'no-cache'],
    '/scan/card-parse.js':   [path.join(__dirname, 'scan', 'card-parse.js'), JS, 'no-cache'],
    // Tesseract.js OCR engine, served locally so the phone never calls a CDN (allowlist, no path input).
    '/scan/ocr/tesseract.min.js': [path.join(NM, 'tesseract.js', 'dist', 'tesseract.min.js'), JS, 'public, max-age=604800'],
    '/scan/ocr/worker.min.js':    [path.join(NM, 'tesseract.js', 'dist', 'worker.min.js'), JS, 'public, max-age=604800'],
    '/scan/ocr/lang/eng.traineddata.gz': [path.join(NM, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), 'application/octet-stream', 'public, max-age=604800'],
  };
  for (const v of ['relaxedsimd-lstm', 'simd-lstm', 'lstm'])
    STATIC[`/scan/ocr/core/tesseract-core-${v}.wasm.js`] = [path.join(NM, 'tesseract.js-core', `tesseract-core-${v}.wasm.js`), JS, 'public, max-age=604800'];
  for (const [url, [file, type, cache]] of Object.entries(STATIC)) {
    R('GET', url, (req, res) => fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
      res.end(data);
    }));
  }
};
