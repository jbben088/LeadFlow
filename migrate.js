const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/opt/leadflow/leadflow.db');
try {
  db.exec("ALTER TABLE users ADD COLUMN signature TEXT NOT NULL DEFAULT '{}'");
  console.log('signature column added successfully');
} catch(e) {
  console.log('Result:', e.message);
}
