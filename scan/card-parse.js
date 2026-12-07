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
  // A line that is one word plus OCR crumbs ("MILLER J", "4EGAN :") → that word, else null.
  const singleWord = l => {
    const [main, ...crumbs] = l.split(/\s+/);
    if (crumbs.some(c => c.length > 2 || /[A-Za-z]{2}/.test(c))) return null;
    if (!/^[A-Za-z0-9][A-Za-z'-]{2,14}$/.test(main) || (main.match(/[A-Za-z]/g) || []).length < 3) return null;
    return main;
  };
  // Edit distance for short strings (near-duplicate lines from the two OCR passes).
  const lev = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
  // "M E G A N" → "MEGAN" (letter-spaced type)
  const unspace = l => l.replace(/\b[A-Za-z](?: [A-Za-z]){2,}\b/g, m => m.replace(/ /g, ''));

  function parseCard(text) {
    const out = { name: '', title: '', company: '', email: '', phone: '', mobile: '', address: '', website: '', linkedIn: '' };
    let lines = String(text || '').split(/\r?\n/).map(l => l.replace(/[|_~`]+/g, ' ').replace(/\s{2,}/g, ' ').trim()).map(unspace).filter(l => l.length > 1);
    // The phone reads each card twice (plain + high-contrast); keep the first copy of each line.
    const seen = new Set(); lines = lines.filter(l => { const k = l.toLowerCase().replace(/[^a-z0-9@]/g, ''); if (seen.has(k)) return false; seen.add(k); return true; });
    const used = new Set();
    let emailPrefix = '';

    // Email: OCR often adds spaces around "@" and "." — close them up on lines that contain "@".
    lines.forEach((l, i) => {
      if (out.email || !l.includes('@')) return;
      const fixed = l.replace(/\s*([@.])\s*/g, '$1');
      const m = fixed.match(EMAIL_RE);
      if (m) {
        out.email = m[0].replace(/^[._-]+/, '').toLowerCase(); used.add(i);
        // "dana.whitfield@" is often read as "Lana whitfield@": keep the word before it for a fix-up once the name is known.
        if (fixed[m.index - 1] === ' ') emailPrefix = (fixed.slice(0, m.index).trim().split(/\s+/).pop() || '').toLowerCase().replace(/[^a-z]/g, '');
      }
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
      if (STATE_ZIP_RE.test(l) || (/^\d+\s+\S+/.test(l) && STREET_RE.test(l))) {
        used.add(i);
        if (!addr.some(a => lev(a.toLowerCase(), l.toLowerCase()) <= Math.max(3, l.length * 0.1))) addr.push(l);
      }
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

    // Names printed as two stacked words (e.g. "MEGAN" / "MILLER"), often in light, letter-spaced
    // type. Matched to the email (mmiller8@ → initial "m" + surname "miller"), which also fixes a
    // misread first letter ("4EGAN" / "TEGAN" → "MEGAN").
    const localLetters = (out.email.split('@')[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    const fixInitial = (first, last) => {
      if (!localLetters.endsWith(last.toLowerCase()) && !localLetters.startsWith(last.toLowerCase())) return first;
      const initial = localLetters.endsWith(last.toLowerCase()) ? localLetters.slice(0, localLetters.length - last.length) : '';
      if (initial.length !== 1 || first.length < 4 || first[0].toLowerCase() === initial) return first;
      return initial.toUpperCase() + first.slice(1);
    };
    let pairName = null;
    for (let j = 0; j < rest.length - 1 && !pairName; j++) {
      const a = rest[j], b = rest[j + 1];
      if (b.i !== a.i + 1) continue;
      const w1 = singleWord(a.l), w2 = singleWord(b.l);
      if (!w1 || !w2 || [w1, w2].some(w => TITLE_RE.test(w) || COMPANY_RE.test(w))) continue;
      const l2 = w2.toLowerCase();
      if (!(localLetters.length > 3 && l2.length > 2 && localLetters.includes(l2))) continue;
      const first = fixInitial(w1, w2);
      if (!/^[A-Za-z][A-Za-z'-]+$/.test(first)) continue;
      pairName = { name: titleCase(`${first} ${w2}`), xs: [a, b] };
    }
    // Only the surname line was read: use initial + surname from the email ("M. Miller").
    if (!pairName && localLetters.length > 3) {
      const x = rest.find(x => { const w = singleWord(x.l); return w && /^[A-Za-z]+$/.test(w) && w.length > 2 && localLetters.length - w.length === 1 && localLetters.endsWith(w.toLowerCase()); });
      if (x) pairName = { name: `${localLetters[0].toUpperCase()}. ${titleCase(singleWord(x.l))}`, xs: [x] };
    }
    let nameX = null;
    if (pairName) out.name = pairName.name;
    else {
      nameX = best(rest, nameScore, 0);
      if (nameX) { out.name = nameX.l.replace(/^([a-z])/, c => c.toUpperCase()); if (isAllCaps(out.name)) out.name = titleCase(out.name); }
    }
    // Email fix-up: "whitfield@…" with "Lana" just before it and name "Dana R. Whitfield" → "dana.whitfield@…".
    // Also "sanawhitfield@" (dot lost, first letter misread) → "dana.whitfield@".
    if (out.name && out.email) {
      const nameToks = out.name.toLowerCase().split(/\s+/).map(t => t.replace(/[^a-z]/g, '')).filter(Boolean);
      const first = nameToks[0] || '', lastN = nameToks[nameToks.length - 1] || '';
      const [local, dom] = out.email.split('@');
      if (first.length > 2 && lastN.length > 2 && first !== lastN && !local.includes(first)) {
        if (emailPrefix && local.startsWith(lastN) && lev(emailPrefix, first) <= 1) out.email = `${first}.${local}@${dom}`;
        else if (local.endsWith(lastN) && local.length > lastN.length + 2 && lev(local.slice(0, -lastN.length).replace(/[._-]$/, ''), first) <= 1) out.email = `${first}.${lastN}@${dom}`;
      }
    }
    const rest2 = rest.filter(x => x !== nameX && !(pairName && pairName.xs.includes(x)));
    const titleX = best(rest2, x => (TITLE_RE.test(x.l) ? 2 : -9) + (nameX && Math.abs(x.i - nameX.i) <= 2 ? 1 : 0) - (overlap(x.l, domainToks) ? 2 : 0), 0);
    if (titleX) out.title = isAllCaps(titleX.l) ? titleCase(titleX.l).replace(/(Of|And|The|For|To)/g, m => m.toLowerCase()) : titleX.l;
    const rest3 = rest2.filter(x => x !== titleX);
    const compX = best(rest3, companyScore, 1);
    if (compX) out.company = isAllCaps(compX.l) ? titleCase(compX.l) : compX.l;
    else if (domain) out.company = titleCase(domain.replace(/-/g, ' '));

    out.unusedLines = rest3.filter(x => x !== compX).map(x => x.l);
    return out;
  }
  return parseCard;
});
