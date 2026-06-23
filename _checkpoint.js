const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const db = new DatabaseSync(path.join(__dirname, 'leadflow.db'));
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
const rows = db.prepare("SELECT module, COUNT(*) as cnt FROM research GROUP BY module").all();
console.log('Checkpoint complete. Record counts:');
rows.forEach(r => console.log(' ', r.module + ':', r.cnt));
try {
  const leads = db.prepare('SELECT COUNT(*) as cnt FROM leads').all();
  console.log('  leads:', leads[0].cnt);
} catch(e) {}
try {
  const users = db.prepare("SELECT COUNT(*) as cnt FROM users").all();
  console.log('  users:', users[0].cnt);
} catch(e) {}
db.close();
console.log('Done. leadflow.db is ready to upload.');
