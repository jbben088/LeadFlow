// ── Business-card scanner ─────────────────────────────────────────────────────
// Mobile page (/scan) that photographs a business card, reads it with Claude Haiku vision,
// lets the user review/edit plus add "Where met" and notes, and saves ONE new lead into
// Active Leads. Saves are idempotent on the phone-generated clientId, so a queued scan that
// is retried after the laptop comes back online never creates a duplicate.
const fs   = require('fs');
const path = require('path');
const { claudeEmail, attachDraft } = require('./followup-email');

const SCAN_DIR = process.env.LEADFLOW_SCAN_DIR || path.join(__dirname, 'card-scans');
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;           // decoded image limit
const FIELDS = ['name', 'title', 'company', 'email', 'phone', 'mobile', 'address', 'website', 'linkedIn'];
const SOURCES_OK = ['LinkedIn','Referral / Warm Intro','Conference / Event','Government / RFP','Cold Email','Cold Call','Partner','TAAD','Blinq','LeadFlow','Other'];

const PROMPT = `You are reading a photo of a business card (or a contact screen). Extract the contact details exactly as printed.
Return ONLY a JSON object, no prose, with these string keys:
name, title, company, email, phone, mobile, address, website, linkedIn, confidence
- phone: main office/direct number; mobile: cell number if separately labelled (else "").
- address: one line, comma separated.
- website / linkedIn: as printed (no invented URLs).
- confidence: "high", "medium" or "low" for the read overall.
Use "" for anything not on the card. Never guess or invent values.`;

const clean = v => (typeof v === 'string' ? v : '').trim().slice(0, 500);
const uid   = p => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const safeId = s => /^[A-Za-z0-9_-]{6,64}$/.test(s || '') ? s : null;

function decodeImage(image) {
  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/s.exec(image || '');
  if (!m) return null;
  const buf = Buffer.from(m[3], 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  return { mediaType: m[1], ext: m[2] === 'jpeg' ? 'jpg' : m[2], base64: m[3], buf };
}

function parseJsonLoose(text) {
  if (!text) return null;
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try { return JSON.parse(text.slice(s, e + 1)); } catch { return null; }
}

module.exports = function registerScanCard({ R, db, requireAuth, jsonRes, parseBody, getSettings, callAnthropicAPI, logUsage, isUnderBudget }) {

  async function readCard(img) {
    const apiKey = (getSettings().anthropicApiKey || '').trim();
    if (!apiKey) throw new Error('No Anthropic API key configured in LeadFlow settings.');
    if (!isUnderBudget()) throw new Error('Monthly API budget reached.');
    const resp = await callAnthropicAPI(apiKey, [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } },
      { type: 'text', text: PROMPT },
    ] }], 800);
    if (!resp || resp.type === 'error' || !Array.isArray(resp.content)) throw new Error((resp && resp.error && resp.error.message) || 'Card reader did not respond.');
    if (resp.usage) logUsage(resp.usage.input_tokens || 0, resp.usage.output_tokens || 0, 'card_scan');
    const text = resp.content.filter(c => c.type === 'text').map(c => c.text).join('');
    const out = parseJsonLoose(text);
    if (!out) throw new Error('Could not read the card. Try a sharper, closer photo.');
    const fields = {}; FIELDS.forEach(k => fields[k] = clean(out[k]));
    fields.confidence = ['high', 'medium', 'low'].includes(out.confidence) ? out.confidence : 'medium';
    return fields;
  }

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

  // Read a card photo → extracted fields (nothing is saved).
  R('POST', '/api/scan-card', async (req, res) => {
    if (!requireAuth(req, res)) return;
    const { image } = await parseBody(req);
    const img = decodeImage(image);
    if (!img) return jsonRes(res, 400, { ok: false, error: 'Send a JPEG, PNG or WebP photo under 6 MB.' });
    try {
      const fields = await readCard(img);
      jsonRes(res, 200, { ok: true, fields, duplicates: findDuplicates(fields) });
    } catch (e) { console.error('[scan] read failed:', e.message); jsonRes(res, 502, { ok: false, error: e.message }); }
  });

  // Save one scanned contact as a new Active Lead. If fields are missing (a scan queued while
  // offline before it could be read), the card is read here first.
  R('POST', '/api/scan-card/save', async (req, res) => {
    const s = requireAuth(req, res); if (!s) return;
    const body = await parseBody(req);
    const clientId = safeId(body.clientId);
    if (!clientId) return jsonRes(res, 400, { ok: false, error: 'Missing clientId' });
    const leadId = `scan-${clientId}`;

    const existing = db.prepare('SELECT data FROM leads WHERE id=?').get(leadId);
    if (existing) { const d = JSON.parse(existing.data); return jsonRes(res, 200, { ok: true, already: true, lead: { id: d.id, name: d.name, org: d.org }, draft: d.followUpEmail || null }); }

    const img = body.image ? decodeImage(body.image) : null;
    let f = {}; FIELDS.forEach(k => f[k] = clean((body.fields || {})[k]));
    let autoRead = false;
    if (!f.name && !f.email && !f.phone) {
      if (!img) return jsonRes(res, 400, { ok: false, error: 'Enter at least a name, email or phone.' });
      try { f = { ...f, ...(await readCard(img)) }; autoRead = true; }
      catch (e) { return jsonRes(res, 502, { ok: false, error: e.message }); }
    }
    if (!body.force) {
      const dups = findDuplicates({ email: f.email, name: f.name, company: f.company });
      if (dups.length) return jsonRes(res, 409, { ok: false, duplicate: true, duplicates: dups, fields: f, error: 'This contact is already in LeadFlow.' });
    }

    const whereMet = clean(body.whereMet);
    const notesText = clean(body.notes).slice(0, 4000);
    const source = SOURCES_OK.includes(body.source) ? body.source : 'Conference / Event';
    const now = new Date().toISOString();
    let cardImage = '';
    if (img) {
      fs.mkdirSync(SCAN_DIR, { recursive: true });
      cardImage = `${clientId}.${img.ext}`;
      fs.writeFileSync(path.join(SCAN_DIR, cardImage), img.buf);
    }
    const noteLines = [
      whereMet ? `Where met: ${whereMet}` : '',
      notesText,
      [f.mobile && `Mobile: ${f.mobile}`, f.address && `Address: ${f.address}`, f.website && `Website: ${f.website}`].filter(Boolean).join('\n'),
      autoRead ? 'Card was read automatically after an offline scan: please check the details.' : '',
      `Added from a business-card scan by ${s.username}.`,
    ].filter(Boolean).join('\n\n');

    let lead = {
      id: leadId, name: f.name || f.email || 'Unknown contact', org: f.company, title: f.title, email: f.email,
      phone: f.phone || f.mobile, linkedIn: f.linkedIn, website: f.website, address: f.address,
      stage: 'Target', source, sector: 'Commercial', value: null, serviceLine: '', platform: '', industry: '', companySize: '', painPoint: '',
      connectionStrength: 'Warm — mutual connection / known',
      nextAction: whereMet ? `Follow up: met at ${whereMet}` : 'Follow up after meeting',
      followUpDate: /^\d{4}-\d{2}-\d{2}$/.test(body.followUpDate || '') ? body.followUpDate : '', closeDate: '',
      labels: ['commercial', 'warm', 'src-card-scan'],
      notes: [{ id: uid('n'), text: noteLines, createdAt: now }],
      activities: [], createdAt: now, updatedAt: now, lastActivity: null,
      sourceModule: 'Card Scan', whereMet, cardImage,
    };
    // Follow-up email draft, stored on the lead (Blair sends it later from LeadFlow's Outreach window).
    if (body.draftEmail !== false && lead.email) {
      const draft = await claudeEmail(lead, notesText, { getSettings, callAnthropicAPI, logUsage, isUnderBudget });
      lead = attachDraft(lead, draft, { by: s.username, nowIso: now });
    }
    db.prepare('INSERT OR IGNORE INTO leads (id, data) VALUES (?, ?)').run(lead.id, JSON.stringify(lead));
    console.log(`[scan] lead saved: ${lead.name} (${lead.org || 'no company'}) by ${s.username}${lead.followUpEmail ? ' + follow-up draft (' + lead.followUpEmail.method + ')' : ''}`);
    jsonRes(res, 200, { ok: true, lead: { id: lead.id, name: lead.name, org: lead.org }, draft: lead.followUpEmail || null });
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
    d.followUpEmail = { ...(d.followUpEmail || { status: 'draft', createdAt: nowIso }), subject: subject.slice(0, 200), body: body.slice(0, 6000), updatedAt: nowIso };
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
  const STATIC = {
    '/scan':                 ['scan.html', 'text/html; charset=utf-8'],
    '/scan.webmanifest':     ['scan.webmanifest', 'application/manifest+json'],
    '/scan-sw.js':           ['scan-sw.js', 'application/javascript; charset=utf-8'],
    '/scan-icon.svg':        ['scan-icon.svg', 'image/svg+xml'],
  };
  for (const [url, [file, type]] of Object.entries(STATIC)) {
    R('GET', url, (req, res) => fs.readFile(path.join(__dirname, 'scan', file), (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(data);
    }));
  }
};
