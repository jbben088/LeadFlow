// ── Lead owner for a login ────────────────────────────────────────────────────
// Leads are owned by a team-member name (Settings → Team Members: Blair, David…), the same
// names Research and the Dashboard use. A login maps to one of them by, in order:
// the Team Member picked in My Signature, the signature's first name, the login name, or the
// part of the login before "@". Returns '' when nothing matches (lead stays unassigned).
// Same rules as `myMember` in leads.html.
function ownerForUser(db, username) {
  if (!username) return '';
  let team = [];
  try { team = (JSON.parse(db.prepare("SELECT value FROM settings WHERE key='main'").get().value).teamMembers) || []; } catch {}
  if (!team.length) team = ['Blair', 'David', 'JB', 'Greg'];
  let prof = {};
  try { prof = JSON.parse((db.prepare('SELECT signature FROM users WHERE username=?').get(username) || {}).signature || '{}') || {}; } catch {}
  const find = v => v ? team.find(m => m.toLowerCase() === String(v).toLowerCase()) : undefined;
  return find(prof.teamMember) || find(String(prof.name || '').trim().split(/\s+/)[0]) || find(username) || find(String(username).split('@')[0]) || '';
}
module.exports = { ownerForUser };
