const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { acquireGovernanceProcessLock } = require('./governanceProcessLock');
const { GOVERNANCE_EXECUTION_TRANSACTIONS_FILE } = require('./jsonGovernanceExecutionTransactionStore');
const { GOVERNANCE_REVIEW_DECISIONS_FILE } = require('./jsonGovernanceReviewDecisionStore');
const { GOVERNANCE_APPROVED_PLANS_FILE } = require('./jsonGovernanceApprovedPlanStore');
const { encodeBackup, decodeBackup, validateDocument, summarizeBackup } = require('./governanceBackupBundleRepository');

// Restore the journal first and expose executable plans last, even on retry.
const files = Object.freeze({
  transactions: path.basename(GOVERNANCE_EXECUTION_TRANSACTIONS_FILE),
  decisions: path.basename(GOVERNANCE_REVIEW_DECISIONS_FILE),
  plans: path.basename(GOVERNANCE_APPROVED_PLANS_FILE)
});

function refuse(code, message) {
  throw Object.assign(new Error(message), { code });
}

function stat(filename) {
  return fs.lstatSync(filename, { throwIfNoEntry: false });
}

function readFile(filename) {
  const entry = stat(filename);
  if (!entry) return null;
  if (!entry.isFile()) refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Expected a regular file');
  return fs.readFileSync(filename);
}

function assertBackupPath(backupFile) {
  if (typeof backupFile !== 'string' || !path.isAbsolute(backupFile) || path.extname(backupFile) !== '.json' ||
      (process.platform === 'win32' && path.basename(backupFile).includes(':'))) {
    refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Use an explicit absolute .json backup path');
  }
}

function resolveLocations({ offline, dataDirectory, backupFile }) {
  if (offline !== true) refuse('GOVERNANCE_BACKUP_OFFLINE_REQUIRED', 'Stop all governance processes before backup or restore');
  assertBackupPath(backupFile);
  if (typeof dataDirectory !== 'string' || !path.isAbsolute(dataDirectory)) {
    refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Use an explicit absolute governance data directory');
  }
  const directory = fs.realpathSync(dataDirectory);
  if (!fs.statSync(directory).isDirectory()) refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Expected a governance data directory');
  const backup = path.join(fs.realpathSync(path.dirname(backupFile)), path.basename(backupFile));
  const relative = path.relative(directory, backup);
  if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) {
    refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Keep backup files outside the governance data directory');
  }
  const paths = Object.fromEntries(Object.entries(files).map(([kind, name]) => [kind, path.join(directory, name)]));
  return { directory, backup, paths };
}

function acquireSqlite(filename) {
  const entry = stat(filename);
  if ((entry && (!entry.isFile() || entry.nlink !== 1)) || ['-wal', '-shm', '-journal'].some(suffix => stat(filename + suffix))) {
    refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'SQLite lock sidecar needs offline review');
  }
  if (entry?.size) {
    const descriptor = fs.openSync(filename, 'r');
    const header = Buffer.alloc(20);
    try { fs.readSync(descriptor, header); } finally { fs.closeSync(descriptor); }
    // Opening a WAL-mode file for an exclusive lock could itself create WAL artifacts.
    if (header.toString('ascii', 0, 16) !== 'SQLite format 3\0' || header[18] !== 1 || header[19] !== 1) {
      refuse('GOVERNANCE_BACKUP_UNSAFE_PATH', 'Unexpected SQLite lock sidecar format');
    }
  }
  const release = acquireGovernanceProcessLock(filename);
  if (!release) refuse('GOVERNANCE_BACKUP_BUSY', 'Governance SQLite lock is busy');
  return release;
}

function acquireJsonWriter(filename) {
  let descriptor;
  try { descriptor = fs.openSync(filename, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') refuse('GOVERNANCE_BACKUP_BUSY', 'Governance JSON writer lock is present');
    throw error;
  }
  return () => {
    try { fs.closeSync(descriptor); } finally { fs.unlinkSync(filename); }
  };
}

function withStoreLocks({ directory, paths }, action) {
  const execution = acquireSqlite(paths.transactions + '.execution.sqlite');
  try {
    const journal = acquireSqlite(paths.transactions + '.writer.sqlite');
    try {
      const decisions = acquireJsonWriter(paths.decisions + '.write.lock');
      try {
        const plans = acquireJsonWriter(paths.plans + '.write.lock');
        try {
          const legacyPrefix = files.transactions.toLowerCase() + '.';
          if (fs.readdirSync(directory).some(name => name.toLowerCase().startsWith(legacyPrefix) && name.toLowerCase().endsWith('.lock'))) {
            refuse('GOVERNANCE_BACKUP_BUSY', 'Legacy governance journal lock requires offline review');
          }
          return action();
        } finally { plans(); }
      } finally { decisions(); }
    } finally { journal(); }
  } finally { execution(); }
}

function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  const descriptor = fs.openSync(directory, 'r');
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function publishFile(filename, bytes) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(descriptor, bytes);
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    // A hard link publishes complete bytes atomically without rename's replace behavior.
    fs.linkSync(temporary, filename);
    syncDirectory(path.dirname(filename));
  } finally { fs.unlinkSync(temporary); }
}

function readDocuments(paths) {
  return Object.fromEntries(Object.entries(paths).map(([kind, filename]) => {
    const bytes = readFile(filename);
    if (bytes !== null) validateDocument(kind, bytes);
    return [kind, bytes];
  }));
}

function createGovernanceBackup(options = {}) {
  const locations = resolveLocations(options);
  return withStoreLocks(locations, () => {
    const bundle = encodeBackup(readDocuments(locations.paths));
    publishFile(locations.backup, bundle.bytes);
    return summarizeBackup(bundle);
  });
}

function loadBackup(backupFile) {
  const bytes = readFile(backupFile);
  if (!bytes) refuse('GOVERNANCE_BACKUP_NOT_FOUND', 'Governance backup file is missing');
  return decodeBackup(bytes);
}

function verifyGovernanceBackup({ backupFile } = {}) {
  assertBackupPath(backupFile);
  return summarizeBackup(loadBackup(backupFile));
}

// Offline attestation is a caller precondition, not a service shutdown mechanism.
function restoreGovernanceBackup(options = {}) {
  const { mode = 'preserve-live-journal' } = options;
  if (!['preserve-live-journal', 'disposable'].includes(mode)) throw new Error('Unknown governance restore mode');
  const locations = resolveLocations(options);
  const bundle = loadBackup(locations.backup);
  return withStoreLocks(locations, () => {
    const current = readDocuments(locations.paths);
    const { documents } = bundle;
    const pending = [];
    for (const kind of Object.keys(files)) {
      const live = current[kind];
      const saved = documents[kind];
      if (live ? !saved?.equals(live) : kind === 'transactions' && mode === 'preserve-live-journal') {
        refuse('GOVERNANCE_BACKUP_RESTORE_CONFLICT', `Governance ${kind} differs or the live journal is missing; no documents restored`);
      }
      if (!live && saved) pending.push(kind);
    }
    // Do not roll back an installed journal. On I/O failure stay offline and retry
    // with the same bundle; identical files are accepted and only missing files are installed.
    try {
      for (const kind of pending) publishFile(locations.paths[kind], documents[kind]);
    } catch (error) {
      error.restoreMayBePartial = true;
      throw error;
    }
    return { ...summarizeBackup(bundle), restored: pending };
  });
}

module.exports = { createGovernanceBackup, verifyGovernanceBackup, restoreGovernanceBackup };
