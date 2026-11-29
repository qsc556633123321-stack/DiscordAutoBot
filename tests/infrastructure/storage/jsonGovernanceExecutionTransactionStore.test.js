const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const { createJsonGovernanceExecutionTransactionStore } = require('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');
let root = {};
const locks = new Map();
function lockCoordinator() { return { acquire: ({ guildId, ownerToken }) => { if (locks.has(guildId)) return false; locks.set(guildId, ownerToken); return true; }, release: ({ guildId, ownerToken }) => { if (locks.get(guildId) !== ownerToken) return false; locks.delete(guildId); return true; } }; }
const store = createJsonGovernanceExecutionTransactionStore({ filePath: 'memory.json', lockCoordinator: lockCoordinator(), store: { readJson: () => structuredClone(root), updateJson: (_path, updater) => { root = updater(structuredClone(root)); return root; } } });
assert.equal(store.acquireLock({ guildId: 'one', planFingerprint: 'plan-a', ownerToken: 'owner-a' }), true);
assert.equal(store.acquireLock({ guildId: 'one', planFingerprint: 'plan-b', ownerToken: 'owner-b' }), false);
store.createTransaction({ transaction: { transactionId: 'tx-a', guildId: 'one', planFingerprint: 'plan-a', status: 'EXECUTING' } });
assert.equal(store.findActiveTransaction({ guildId: 'one' }).transactionId, 'tx-a');
assert.equal(store.recoverInterrupted({ guildId: 'one' }), 0);
assert.equal(store.listTransactions({ guildId: 'one' })[0].status, 'EXECUTING');
assert.equal(store.releaseLock({ guildId: 'one', ownerToken: 'owner-b' }), false);
assert.equal(store.releaseLock({ guildId: 'one', ownerToken: 'owner-a' }), true);
assert.equal(store.recoverInterrupted({ guildId: 'one' }), 1);
assert.equal(store.findActiveTransaction({ guildId: 'one' }).status, 'INTERRUPTED_REQUIRES_REVIEW');
assert.equal(store.recoverInterrupted({ guildId: 'one' }), 0);
store.createTransaction({ transaction: { transactionId: 'tx-b', guildId: 'one', planFingerprint: 'plan-b', status: 'SUCCEEDED' } });
assert.equal(store.findSucceededPlan({ guildId: 'one', planFingerprint: 'plan-b' }).transactionId, 'tx-b');
assert.equal(store.findSucceededPlan({ guildId: 'two', planFingerprint: 'plan-b' }), null);
store.recordAudit({ guildId: 'one', event: 'TEST', timestamp: 'now' });
assert.equal(store.listAudit({ guildId: 'one' }).length, 2);
assert.equal(store.listAudit({ guildId: 'one' }).some((event) => event.event === 'INTERRUPTED_REQUIRES_REVIEW'), true);
console.log('JSON governance execution transaction store tests passed.');

test('approval input writers and executors exclude each other across processes without journaling approval writes', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-approval-lock-'));
  const filePath = path.join(directory, 'journal.json');
  const transactionStore = createJsonGovernanceExecutionTransactionStore({ filePath });
  const writer = { guildId: 'approval-guild' };
  const executor = { guildId: 'execution-guild', ownerToken: 'executor', planFingerprint: 'plan' };
  const runContender = (mode) => execFileSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const [modulePath, filePath, mode] = process.argv.slice(1);
    const store = require(modulePath).createJsonGovernanceExecutionTransactionStore({ filePath });
    async function run() {
      if (mode === 'writer') {
        await assert.rejects(store.withApprovalInputWriteLock({ guildId: 'approval-guild' },
          () => assert.fail('contending writer ran')), { code: 'EXECUTION_LOCKED' });
      } else {
        assert.equal(store.acquireLock({ guildId: 'execution-guild', ownerToken: 'child', planFingerprint: 'plan' }), false);
      }
    }
    run().catch(error => { console.error(error); process.exitCode = 1; });
  `, require.resolve('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore'), filePath, mode], { timeout: 5000 });

  try {
    assert.equal(transactionStore.acquireLock(executor), true);
    try { runContender('writer'); }
    finally { assert.equal(transactionStore.releaseLock(executor), true); }
    const journal = fs.readFileSync(filePath, 'utf8');

    assert.equal(await transactionStore.withApprovalInputWriteLock(writer, async () => {
      await Promise.resolve();
      runContender('executor');
      runContender('writer');
      return 'saved';
    }), 'saved');
    const failure = new Error('approval write failed');
    await assert.rejects(transactionStore.withApprovalInputWriteLock(writer, () => { throw failure; }), error => error === failure);
    assert.equal(fs.readFileSync(filePath, 'utf8'), journal);
    assert.equal(transactionStore.acquireLock(executor), true);
    assert.equal(transactionStore.releaseLock(executor), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
