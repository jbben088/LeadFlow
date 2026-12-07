// Best-guess business-card field parser for OCR text (no AI). Used by the phone scanner (/scan)
// and by tests in Node. Regex for email / phone / website / LinkedIn / address; scoring heuristics
// for name, title and company. Results are a first draft: the morning clean-up corrects them
// against the card photo.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.parseCard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const TITLE_RE = /\b(chief|ceo|cfo|coo|cto|cio|ciso|cmo|president|vice|vp|svp|evp|director|manager|head|lead|officer|partner|principal|owner|founder|co-founder|engineer|architect|consultant|specialist|analyst|associate|executive|chair(man|woman|person)?|board|sales|marketing|operations|account|business development|representative|rep|coordinator|administrator|advisor|adviser|attorney|counsel|accountant|cpa|recruiter|broker|agent|superintendent|supervisor|strategist|scientist|professor|dean)\b/i;
  const COMPANY_RE = /\b(inc|llc|l\.l\.c|llp|corp|corporation|co|company|ltd|limited|group|partners|solutions|systems|technologies|technology|tech|consulting|services|associates|holdings|industries|international|bank|credit union|university|college|agency|labs?|enterprises|ventures|capital|logistics|manufacturing|federal|digital|global|networks?|software|aerospace|avionics|defense|health|healthcare|foundation|institute|chamber)\b/i;
  const STREET_RE = /\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|pkwy|parkway|ct|court|cir|circle|pl|place|hwy|highway|suite|ste|floor|fl|p\.?o\.? box|plaza|square|terrace|trail)\b\.?/i;
  const STATE_ZIP_RE = /\b[A-Z]{2}\s*,?\s*\d{5}(-\d{4})?\b/;
  const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
  const PHONE_RE = /(\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(\s*(x|ext\.?)\s*\d{1,5})?/gi;

  const words = s => s.split(/\s+/).filter(Boolean);
  const titleCase = s => s.toLowerCase().replace(/\b([a-z])/g, (m, c) => c.toUpperCase()).replace(/\b(Llc|Inc|Llp|Usa|Us|Ai|It|Erp)\b/g, m => m.toUpperCase());
  const isAllCaps = s => /[A-Z]{2}/.test(s) && s === s.toUpperCase();
  const tokens = s => (s.toLowerCase().match(/[a-z]{3,}/g) || []);

  function parseCard(text) {
    const out = { name: '', title: '', company: '', email: '', phone: '', mobile: '', address: '', website: '', linkedIn: '' };
    let lines = String(text || '').split(/\r?\n/).map(l => l.replace(/[|_~`]+/g, ' ').replace(/\s{2,}/g, ' ').trim()).filter(l => l.length > 1);
    const used = new Set();

    // Email: OCR often adds spaces around "@" and "." — close them up on lines that contain "@".
    lines.forEach((l, i) => {
      if (out.email || !l.includes('@')) return;
      const fixed = l.replace(/\s*([@.])\s*/g, '$1');
      const m = fixed.match(EMAIL_RE);
      if (m) { out.email = m[0].replace(/^[._-]+/, '').toLowerCase(); used.add(i); }
    });

    // LinkedIn
    lines.forEach((l, i) => {
      const m = l.replace(/\s*([./])\s*/g, '$1').match(/(https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\/(in|company)\/[A-Za-z0-9_-]+/i);
      if (m && !out.linkedIn) { out.linkedIn = m[0]; used.add(i); }
    });

    // Phones, labelled by the text just before each number.
    lines.forEach((l, i) => {
      if (l.includes('@')) return;
      let last = 0, m; PHONE_RE.lastIndex = 0;
      while ((m = PHONE_RE.exec(l))) {
        const digits = m[0].replace(/\D/g, '');
        if (digits.length < 10) continue;
        const label = l.slice(last, m.index).toLowerCase();
        last = m.index + m[0].length;
        const num = m[0].trim();
        if (/(mobile|mob|cell|\bm\b|\bc\b)\s*[:.]?\s*$/.test(label)) { if (!out.mobile) out.mobile = num; }
        else if (/fax|\bf\b/.test(label)) { /* ignore fax */ }
        else if (!out.phone) out.phone = num;
        else if (!out.mobile) out.mobile = num;
        used.add(i);
      }
    });

    // Website (not the email domain line, not LinkedIn)
    lines.forEach((l, i) => {
      if (out.website || l.includes('@') || /linkedin/i.test(l)) return;
      const fixed = l.replace(/\bwww\s+/i, 'www.').replace(/\s*\.\s*/g, '.');
      const m = fixed.match(/(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|ai|co|us|gov|mil|edu|biz|info|tech|example|[a-z]{2})(\/[^\s]*)?\b/i);
      if (m && (/www\.|https?:/i.test(m[0]) || words(l).length <= 2)) { out.website = m[0].toLowerCase(); used.add(i); }
    });

    // Address: a street line and/or a "City, ST 12345" line, joined.
    const addr = [];
    lines.forEach((l, i) => {
      if (used.has(i)) return;
      if (STATE_ZIP_RE.test(l) || (/^\d+\s+\S+/.test(l) && STREET_RE.test(l))) { addr.push(l); used.add(i); }
    });
    out.address = addr.join(', ').replace(/,\s*,/g, ',');

    // Remaining lines: score for company, title, name.
    const rest = lines.map((l, i) => ({ l, i })).filter(x => !used.has(x.i) && /[A-Za-z]/.test(x.l));
    const domain = (out.email.split('@')[1] || out.website.replace(/^(https?:\/\/)?(www\.)?/, '')).split('.')[0] || '';
    const domainToks = new Set(tokens(domain.replace(/-/g, ' ')));
    const localToks = new Set(tokens((out.email.split('@')[0] || '').replace(/[._-]/g, ' ')));
    const overlap = (s, set) => tokens(s).some(t => set.has(t) || [...set].some(d => d.length > 3 && (d.includes(t) || t.includes(d))));

    const companyScore = x => (overlap(x.l, domainToks) ? 4 : 0) + (COMPANY_RE.test(x.l) ? 2 : 0) + (isAllCaps(x.l) ? 1 : 0) - (TITLE_RE.test(x.l) ? 3 : 0) - (overlap(x.l, localToks) ? 3 : 0) + (x.i < 3 ? 0.5 : 0);
    const nameScore = x => {
      const w = words(x.l);
      if (w.length < 2 || w.length > 4 || /\d/.test(x.l) || !/^[A-Za-z][A-Za-z.' -]+$/.test(x.l)) return -9;
      return (overlap(x.l, localToks) ? 4 : 0) + (w.filter(t => /^[A-Z]/.test(t)).length >= w.length - 1 ? 1 : 0) - (COMPANY_RE.test(x.l) ? 2 : 0) - (TITLE_RE.test(x.l) ? 3 : 0) - (isAllCaps(x.l) && !overlap(x.l, localToks) ? 1 : 0);
    };
    const best = (arr, f, min) => { let b = null, bs = min; arr.forEach(x => { const s = f(x); if (s > bs) { b = x; bs = s; } }); return b; };

    const nameX = best(rest, nameScore, 0);
    if (nameX) { out.name = nameX.l.replace(/^([a-z])/, c => c.toUpperCase()); if (isAllCaps(out.name)) out.name = titleCase(out.name); }
    const rest2 = rest.filter(x => x !== nameX);
    const titleX = best(rest2, x => (TITLE_RE.test(x.l) ? 2 : -9) + (nameX && Math.abs(x.i - nameX.i) <= 2 ? 1 : 0) - (overlap(x.l, domainToks) ? 2 : 0), 0);
    if (titleX) out.title = titleX.l;
    const rest3 = rest2.filter(x => x !== titleX);
    const compX = best(rest3, companyScore, 1);
    if (compX) out.company = isAllCaps(compX.l) ? titleCase(compX.l) : compX.l;
    else if (domain) out.company = titleCase(domain.replace(/-/g, ' '));

    out.unusedLines = rest3.filter(x => x !== compX).map(x => x.l);
    return out;
  }
  return parseCard;
});
