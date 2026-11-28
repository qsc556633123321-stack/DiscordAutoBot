const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const {
  createGovernanceBackup, verifyGovernanceBackup, restoreGovernanceBackup
} = require('../../../src/infrastructure/storage/governanceBackupRepository');
const { createJsonGovernanceExecutionTransactionStore } = require('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');

const names = {
  transactions: 'server-governance-execution-transactions.json',
  decisions: 'server-governance-review-decisions.json',
  plans: 'server-governance-approved-plans.json'
};
const guildId = 'test-guild';
const storeFiles = dir => Object.fromEntries(Object.entries(names).map(([kind, name]) => [kind, path.join(dir, name)]));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const readJson = file => JSON.parse(fs.readFileSync(file));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-backup-test-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^governance-backup-test-/);
    fs.rmSync(root, { recursive: true });
  });
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  fs.mkdirSync(source);
  fs.mkdirSync(target);
  const original = storeFiles(source);
  const restored = storeFiles(target);
  const backupFile = path.join(root, 'snapshot.json');
  const backup = { offline: true, dataDirectory: source, backupFile };
  const restore = { offline: true, dataDirectory: target, backupFile, mode: 'disposable' };
  const statuses = ['SUCCEEDED', 'REVIEWED_DO_NOT_REPLAY', 'PARTIAL_ROLLBACK', 'INTERRUPTED_REQUIRES_REVIEW', 'EXECUTING'];
  const transactions = statuses.map(status => ({ guildId, status, transactionId: `tx-${status}`, planFingerprint: `plan-${status}` }));
  transactions.at(-1).pendingWrite = { phase: 'DISPATCHED', operationId: 'uncertain' };
  const lock = { protocol: 'sqlite-v1', ownerToken: 'prior-owner', planFingerprint: transactions.at(-1).planFingerprint, acquiredAt: '2026-11-28T00:00:00Z' };
  const documents = {
    transactions: { transactions, lock, audit: [{ guildId, event: 'REVIEWED_DO_NOT_REPLAY' }] },
    decisions: { decisions: { resource: { guildId, resourceId: 'resource', schemaVersion: 1, decision: 'KEEP' } }, audit: [] },
    plans: { plans: [{ plan: { guildId, planFingerprint: 'plan-SUCCEEDED', operations: [] }, storageStatus: 'ACTIVE' }], audit: [] }
  };
  for (const kind of Object.keys(names)) writeJson(original[kind], { schemaVersion: 1, guilds: { [guildId]: documents[kind] }, extra: 'preserve me' });
  return { source, target, original, restored, backupFile, backup, restore };
}

function assertNoDocuments(files) {
  for (const filename of Object.values(files)) assert.equal(fs.existsSync(filename), false);
}

test('round trip preserves exact bytes, durable ownership, replay holds and uncertainty evidence', t => {
  const { original, restored, backup, restore, backupFile } = fixture(t);
  const sourceStore = createJsonGovernanceExecutionTransactionStore({ filePath: original.transactions });
  const summary = createGovernanceBackup(backup);
  assert.deepEqual(verifyGovernanceBackup({ backupFile }), summary);
  assert.deepEqual(summary.present, ['transactions', 'decisions', 'plans']);
  assert.deepEqual(restoreGovernanceBackup(restore).restored, summary.present);
  for (const kind of Object.keys(names)) assert.deepEqual(fs.readFileSync(restored[kind]), fs.readFileSync(original[kind]));
  assert.deepEqual(restoreGovernanceBackup(restore).restored, []);

  const restoredStore = createJsonGovernanceExecutionTransactionStore({ filePath: restored.transactions });
  assert.deepEqual(restoredStore.listReviewHolds({ guildId }), sourceStore.listReviewHolds({ guildId }));
  assert.ok(restoredStore.findSucceededPlan({ guildId, planFingerprint: 'plan-SUCCEEDED' }));
  assert.ok(restoredStore.findReviewedPlan({ guildId, planFingerprint: 'plan-REVIEWED_DO_NOT_REPLAY' }));
  assert.equal(restoredStore.recoverInterrupted({ guildId }), 1);
  assert.equal(restoredStore.listAudit({ guildId }).at(-1).priorOwnerToken, 'prior-owner');
  assert.equal(restoredStore.listReviewHolds({ guildId }).at(-1).transaction.pendingWrite.operationId, 'uncertain');
});

test('repair requires an unchanged live journal and never replaces an existing document', t => {
  const { original, restored, backup, restore } = fixture(t);
  createGovernanceBackup(backup);
  const repair = { ...restore, mode: undefined };
  assert.throws(() => restoreGovernanceBackup(repair), { code: 'GOVERNANCE_BACKUP_RESTORE_CONFLICT' });
  assertNoDocuments(restored);
  fs.copyFileSync(original.transactions, restored.transactions);
  const liveStore = createJsonGovernanceExecutionTransactionStore({ filePath: restored.transactions });
  liveStore.recordAudit({ guildId, event: 'NEWER_EVIDENCE' });
  const newer = fs.readFileSync(restored.transactions);
  for (const options of [repair, restore]) {
    assert.throws(() => restoreGovernanceBackup(options), { code: 'GOVERNANCE_BACKUP_RESTORE_CONFLICT' });
    assert.deepEqual(fs.readFileSync(restored.transactions), newer);
    assert.equal(fs.existsSync(restored.plans), false);
    assert.equal(fs.existsSync(restored.decisions), false);
  }

  fs.copyFileSync(original.transactions, restored.transactions);
  writeJson(restored.plans, { schemaVersion: 1, guilds: {} });
  const existing = fs.readFileSync(restored.plans);
  assert.throws(() => restoreGovernanceBackup(repair), { code: 'GOVERNANCE_BACKUP_RESTORE_CONFLICT' });
  assert.equal(fs.existsSync(restored.decisions), false);
  assert.deepEqual(fs.readFileSync(restored.plans), existing);
  fs.unlinkSync(restored.plans);
  const journal = fs.statSync(restored.transactions, { bigint: true });
  assert.deepEqual(restoreGovernanceBackup(repair).restored, ['decisions', 'plans']);
  assert.equal(fs.statSync(restored.transactions, { bigint: true }).mtimeNs, journal.mtimeNs);
  assert.deepEqual(fs.readFileSync(restored.transactions), fs.readFileSync(original.transactions));
});

test('validation rejects altered presence, unsupported format and rechecks document schemas after hashing', t => {
  const { original, restored, backup, restore, backupFile } = fixture(t);
  createGovernanceBackup(backup);
  const saved = readJson(backupFile);
  for (const [code, rewrite] of [
    ['GOVERNANCE_BACKUP_INTEGRITY', manifest => { manifest.documents.transactions = null; }],
    ['GOVERNANCE_BACKUP_FORMAT', manifest => { manifest.version = 2; }],
    ['GOVERNANCE_BACKUP_FORMAT', manifest => { manifest.documents['../dashboard.sqlite'] = null; }],
    ['GOVERNANCE_BACKUP_DOCUMENT_SCHEMA', manifest => {
      const corrupt = readJson(original.transactions);
      corrupt.guilds[guildId].transactions[0].status = 'UNKNOWN';
      manifest.documents.transactions = Buffer.from(JSON.stringify(corrupt)).toString('base64');
      const { checksum, ...body } = manifest;
      manifest.checksum = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    }]
  ]) {
    const manifest = structuredClone(saved);
    rewrite(manifest);
    writeJson(backupFile, manifest);
    assert.throws(() => verifyGovernanceBackup({ backupFile }), { code });
    assert.throws(() => restoreGovernanceBackup(restore), { code });
    assertNoDocuments(restored);
    assert.deepEqual(fs.readdirSync(restore.dataDirectory), []);
  }
});

test('offline and safe path checks, absent artifacts, malformed sources and no backup replacement', t => {
  const { original, restored, backup, restore, backupFile } = fixture(t);
  assert.throws(() => createGovernanceBackup({ ...backup, offline: false }), { code: 'GOVERNANCE_BACKUP_OFFLINE_REQUIRED' });
  assert.throws(() => restoreGovernanceBackup({ ...restore, offline: false }), { code: 'GOVERNANCE_BACKUP_OFFLINE_REQUIRED' });
  assert.throws(() => createGovernanceBackup({ ...backup, backupFile: original.plans }), { code: 'GOVERNANCE_BACKUP_UNSAFE_PATH' });
  fs.writeFileSync(original.decisions, '{');
  assert.throws(() => createGovernanceBackup(backup), { code: 'GOVERNANCE_BACKUP_DOCUMENT_SCHEMA' });
  assert.equal(fs.existsSync(backupFile), false);
  fs.unlinkSync(original.decisions);
  assert.deepEqual(createGovernanceBackup(backup).present, ['transactions', 'plans']);
  const bundle = fs.readFileSync(backupFile);
  assert.throws(() => createGovernanceBackup(backup), { code: 'EEXIST' });
  assert.deepEqual(fs.readFileSync(backupFile), bundle);
  assert.deepEqual(restoreGovernanceBackup(restore).restored, ['transactions', 'plans']);
  assert.equal(fs.existsSync(restored.decisions), false);
});

test('acquires all writer and execution locks; existing lock markers are not removed', t => {
  const { original, restored, backup, restore, backupFile } = fixture(t);
  for (const [file, suffix] of [
    [original.transactions, '.write.lock'], [original.transactions, '.other-guild.lock'],
    [original.decisions, '.write.lock'], [original.plans, '.write.lock']
  ]) {
    fs.writeFileSync(file + suffix, 'prior owner');
    assert.throws(() => createGovernanceBackup(backup), { code: 'GOVERNANCE_BACKUP_BUSY' });
    assert.equal(fs.readFileSync(file + suffix, 'utf8'), 'prior owner');
    assert.equal(fs.existsSync(backupFile), false);
    fs.unlinkSync(file + suffix);
  }
  createGovernanceBackup(backup);

  const { acquireGovernanceProcessLock } = require('../../../src/infrastructure/storage/governanceProcessLock');
  const backupModule = require.resolve('../../../src/infrastructure/storage/governanceBackupRepository');
  for (const suffix of ['.execution.sqlite', '.writer.sqlite']) {
    const release = acquireGovernanceProcessLock(restored.transactions + suffix);
    assert.equal(typeof release, 'function');
    try {
      const script = `try { require(${JSON.stringify(backupModule)}).restoreGovernanceBackup(${JSON.stringify(restore)}); } catch (error) { process.stdout.write(error.code || error.message); process.stderr.write(error.message); }`;
      const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 0, result.stderr);
      const hasJournal = fs.existsSync(restored.transactions + suffix + '-journal');
      assert.equal(result.stdout, hasJournal ? 'GOVERNANCE_BACKUP_UNSAFE_PATH' : 'GOVERNANCE_BACKUP_BUSY', result.stderr);
      assertNoDocuments(restored);
    } finally { release(); }
  }
  assert.deepEqual(restoreGovernanceBackup(restore).restored, Object.keys(names));
});

test('SQLite sidecars are never copied or overwritten; recovery artifacts fail closed', t => {
  const { original, restored, backup, restore } = fixture(t);
  const sidecar = restored.transactions + '.execution.sqlite';
  const db = new Database(sidecar);
  try { db.exec('CREATE TABLE marker (value TEXT); INSERT INTO marker VALUES (\'keep\')'); }
  finally { db.close(); }
  const originalBytes = fs.readFileSync(sidecar);
  fs.writeFileSync(original.transactions + '.writer.sqlite-journal', 'needs review');
  assert.throws(() => createGovernanceBackup(backup), { code: 'GOVERNANCE_BACKUP_UNSAFE_PATH' });
  assert.equal(fs.readFileSync(original.transactions + '.writer.sqlite-journal', 'utf8'), 'needs review');
  fs.unlinkSync(original.transactions + '.writer.sqlite-journal');
  createGovernanceBackup(backup);
  restoreGovernanceBackup(restore);
  assert.deepEqual(fs.readFileSync(sidecar), originalBytes);
});

test('partial publication keeps the journal and can resume without replacing it', t => {
  const { restored, original, backup, restore } = fixture(t);
  createGovernanceBackup(backup);
  const link = fs.linkSync;
  const mock = t.mock.method(fs, 'linkSync', (source, target) => {
    if (target === fs.realpathSync(path.dirname(restored.plans)) + path.sep + names.plans) throw new Error('simulated publication failure');
    link(source, target);
  });
  assert.throws(() => restoreGovernanceBackup(restore), { restoreMayBePartial: true, message: 'simulated publication failure' });
  assert.deepEqual(fs.readFileSync(restored.transactions), fs.readFileSync(original.transactions));
  assert.equal(fs.existsSync(restored.decisions), true);
  assert.equal(fs.existsSync(restored.plans), false);
  mock.mock.restore();
  assert.deepEqual(restoreGovernanceBackup(restore).restored, ['plans']);
});
