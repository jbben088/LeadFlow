// ── Follow-up email drafts ─────────────────────────────────────────────────────
// Builds a personalized "great meeting you" follow-up email for a lead met in person
// (Blinq card, business-card scan) and stores it ON THE LEAD. Drafts stay in LeadFlow
// until Blair sends them from the lead's Outreach window. Nothing here sends email.

const SIGNATURE = 'Blair Bass\nRedhawk Federal\nbbass@redhawkfederal.com';
const REDHAWK_LINE = 'At Redhawk Federal we help organizations with business transformation: ERP and supply chain modernization, AI and automation, and cybersecurity.';

const firstName = n => (String(n || '').trim().split(/\s+/)[0] || 'there').replace(/[,.]$/, '');
// A company "taken from the email domain" (e.g. mochidoki.com) is not a real company name.
const realCompany = org => { const o = String(org || '').trim(); return o && !/^[\w-]+(\.[\w-]+)+$/.test(o) ? o : ''; };
const lowerFirst = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;

function templateEmail(lead) {
  const where = String(lead.whereMet || '').trim();
  const title = String(lead.title || '').trim();
  const company = realCompany(lead.org);
  const about = title && company ? `your work as ${title} at ${company}`
    : company ? `your work at ${company}`
    : title ? `your work as ${title}`
    : `what you're working on`;
  const opener = where
    ? `It was great meeting you at ${where}, and I wanted to follow up while our conversation is fresh.`
    : `It was great meeting you recently, and I wanted to follow up while our conversation is fresh.`;
  const subject = where ? `Great meeting you at ${where}` : 'Great meeting you';
  const body = `Hi ${firstName(lead.name)},

${opener}

I'd like to learn more about ${about}. ${REDHAWK_LINE} There may be some good ways for us to work together.

Would you have 20 minutes for a call in the next week or two?

Best regards,

${SIGNATURE}`;
  return { subject, body };
}

// Personalized with Claude when the user wrote meeting notes. Falls back to the template on any failure.
async function claudeEmail(lead, notes, { getSettings, callAnthropicAPI, logUsage, isUnderBudget }) {
  const base = templateEmail(lead);
  const apiKey = (getSettings().anthropicApiKey || '').trim();
  if (!notes || !apiKey || !isUnderBudget()) return { ...base, method: 'template' };
  const prompt = `Write a short, warm follow-up email from Blair Bass (Redhawk Federal) to someone Blair just met in person.
Contact: ${lead.name || ''}${lead.title ? ', ' + lead.title : ''}${realCompany(lead.org) ? ', ' + realCompany(lead.org) : ''}
Where they met: ${lead.whereMet || '(not recorded)'}
Blair's private meeting notes (use them to reference what was discussed and any agreed next step; NEVER repeat private judgments or assessments about the person or their company, e.g. budget, personality, likelihood to buy):
"""${notes}"""

Use this email as the model for tone, length and structure, and keep the Redhawk sentence and the signature exactly:
Subject: ${base.subject}
${base.body}

Return ONLY JSON: {"subject": "...", "body": "..."} — plain text body, no markdown, no placeholders in brackets.`;
  try {
    const resp = await callAnthropicAPI(apiKey, [{ role: 'user', content: prompt }], 900);
    if (!resp || resp.type === 'error' || !Array.isArray(resp.content)) throw new Error((resp && resp.error && resp.error.message) || 'no response');
    if (resp.usage) logUsage(resp.usage.input_tokens || 0, resp.usage.output_tokens || 0, 'followup_email');
    const text = resp.content.filter(c => c.type === 'text').map(c => c.text).join('');
    const s = text.indexOf('{'), e = text.lastIndexOf('}');
    const out = JSON.parse(text.slice(s, e + 1));
    if (!out.subject || !out.body || !String(out.body).includes('Blair Bass')) throw new Error('bad draft');
    return { subject: String(out.subject).slice(0, 200), body: String(out.body).slice(0, 6000), method: 'claude' };
  } catch (err) {
    console.warn('[followup] Claude draft failed, using template:', err.message);
    return { ...base, method: 'template' };
  }
}

// Store the draft on the lead, log a "drafted" activity, and set today's follow-up date if none is set.
function attachDraft(lead, draft, { by = '', nowIso = new Date().toISOString() } = {}) {
  const today = nowIso.slice(0, 10);
  const id = `act-fu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    ...lead,
    followUpEmail: { subject: draft.subject, body: draft.body, method: draft.method || 'template', status: 'draft', createdAt: nowIso, createdBy: by },
    followUpDraftedAt: nowIso,
    followUpDate: lead.followUpDate || today,
    activities: [...(lead.activities || []), {
      id, type: 'email', subject: 'Follow-up email drafted, ready to send',
      dueDate: nowIso.slice(0, 16), followUpDate: '', done: false, createdAt: nowIso,
      note: 'Open 📧 Scripts → Email to review the saved draft and send it.',
    }],
    updatedAt: nowIso,
  };
}

module.exports = { templateEmail, claudeEmail, attachDraft, SIGNATURE };
