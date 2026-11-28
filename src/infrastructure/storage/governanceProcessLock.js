const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

function acquireGovernanceProcessLock(filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  let db;
  try {
    db = new Database(filename, { timeout: 0 });
    db.exec('BEGIN EXCLUSIVE');
    return () => db.close();
  } catch (error) {
    db?.close();
    if (error.code === 'SQLITE_BUSY') return null;
    throw error;
  }
}

module.exports = { acquireGovernanceProcessLock };
