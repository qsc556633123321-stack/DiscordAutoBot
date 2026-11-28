const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonGovernanceApprovedPlanStore } = require('../../../src/infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createJsonGovernanceReviewDecisionStore } = require('../../../src/infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { createJsonGovernanceExecutionTransactionStore } = require('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kuro-governance-store-'));
const malformedPath = path.join(directory, 'malformed.json');
fs.writeFileSync(malformedPath, '{not-json', 'utf8');

for (const createStore of [
  createJsonGovernanceApprovedPlanStore,
  createJsonGovernanceReviewDecisionStore,
  createJsonGovernanceExecutionTransactionStore
]) {
  const store = createStore({ filePath: malformedPath });
  assert.throws(() => {
    if (store.listPlans) store.listPlans({ guildId: 'guild-a' });
    else if (store.listDecisions) store.listDecisions({ guildId: 'guild-a' });
    else store.listTransactions({ guildId: 'guild-a' });
  }, SyntaxError);
}

for (const invalid of [{}, { schemaVersion: 2, guilds: {} }, { schemaVersion: 1, guilds: [] }, { schemaVersion: 1, guilds: { 'guild-a': { transactions: [] } } }]) {
  fs.writeFileSync(malformedPath, JSON.stringify(invalid));
  const bad = createJsonGovernanceExecutionTransactionStore({ filePath: malformedPath });
  assert.throws(() => bad.listTransactions({ guildId: 'guild-a' }), /Invalid governance/);
  assert.throws(() => bad.recordAudit({ guildId: 'guild-a', event: 'TEST' }), /Invalid governance/);
  assert.deepEqual(JSON.parse(fs.readFileSync(malformedPath)), invalid);
}
const transactionPath = path.join(directory, 'transactions.json');
const first = createJsonGovernanceExecutionTransactionStore({ filePath: transactionPath });
const second = createJsonGovernanceExecutionTransactionStore({ filePath: transactionPath });
const processLockModule = require.resolve('../../../src/infrastructure/storage/governanceProcessLock');
const { spawnSync } = require('node:child_process');
const jsonStore = require.resolve('../../../src/infrastructure/storage/jsonStore');
const { updateJsonStrict } = require(jsonStore);
const shared = path.join(directory, 'shared.json');
updateJsonStrict(shared, () => {
  const child = spawnSync(process.execPath, ['-e', `try { require(process.argv[1]).updateJsonStrict(process.argv[2], () => ({other:1})); process.exitCode=1; } catch(e) { if(e.code !== 'EEXIST') throw e; }`, jsonStore, shared], { timeout: 10000 });
  assert.equal(child.status, 0);
  return { first: 1 };
});
assert.deepEqual(updateJsonStrict(shared, current => ({ ...current, other: 1 })), { first: 1, other: 1 });

const writerCrash = spawnSync(process.execPath, ['-e', `
  if (!require(process.argv[1]).acquireGovernanceProcessLock(process.argv[2])) process.exit(2);
  process.exit(71);
`, processLockModule, transactionPath + '.writer.sqlite'], { timeout: 10000 });
assert.equal(writerCrash.status, 71);
first.recordAudit({ guildId: 'guild-a', event: 'WRITER_REACQUIRED' });

const transactionModule = require.resolve('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');
for (const phase of ['BEFORE_INTENT', 'DISPATCHED', 'AWAITING_VERIFICATION', 'VERIFIED']) {
  const crashPath = path.join(directory, phase + '.json');
  const child = spawnSync(process.execPath, ['-e', `
    const [modulePath, filePath, phase] = process.argv.slice(1);
    const store = require(modulePath).createJsonGovernanceExecutionTransactionStore({ filePath });
    const guildId = 'guild-a', ownerToken = 'original', transactionId = 'original-tx';
    if (!store.acquireLock({ guildId, planFingerprint: 'plan', ownerToken })) process.exit(2);
    store.createTransaction({ transaction: { guildId, ownerToken, transactionId, status: 'EXECUTING' } });
    if (phase !== 'BEFORE_INTENT') store.updateTransaction({ transactionId, patch: {
      pendingWrite: phase === 'VERIFIED' ? null : { operationId: 'op-1', phase },
      operations: phase === 'VERIFIED' ? [{ operationId: 'op-1', state: 'SUCCEEDED' }] : []
    } });
    process.exit(71);
  `, transactionModule, crashPath, phase], { timeout: 10000 });
  assert.equal(child.status, 71, child.stderr?.toString());
  const reopened = createJsonGovernanceExecutionTransactionStore({ filePath: crashPath });
  const held = reopened.findActiveTransaction({ guildId: 'guild-a' });
  assert.equal(held.transactionId, 'original-tx');
  assert.equal(reopened.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan', ownerToken: 'replacement' }), false);
  if (phase === 'VERIFIED') assert.equal(held.operations[0].state, 'SUCCEEDED');
  else assert.equal(held.pendingWrite?.phase, phase === 'BEFORE_INTENT' ? undefined : phase);
}
assert.equal(first.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-a' }), true);
assert.equal(second.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-b' }), false);
assert.equal(second.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-a' }), false);
assert.equal(first.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-a' }), true);
assert.equal(second.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-b' }), true);
assert.equal(second.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-b' }), true);
assert.equal(first.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-c', ownerToken: 'owner-c' }), true);
const renameSync = fs.renameSync;
try {
  fs.renameSync = () => { throw Object.assign(new Error('injected release rename failure'), { code: 'EIO' }); };
  assert.throws(() => first.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-c' }), /injected release/);
} finally { fs.renameSync = renameSync; }
assert.equal(second.recoverInterrupted({ guildId: 'guild-a' }), 0);
assert.equal(second.acquireLock({ guildId: 'guild-a', planFingerprint: 'new-plan', ownerToken: 'new-owner' }), true);
assert.equal(second.releaseLock({ guildId: 'guild-a', ownerToken: 'new-owner' }), true);

fs.rmSync(directory, { recursive: true, force: true });
console.log('JSON governance fail-closed and file-lock tests passed.');
