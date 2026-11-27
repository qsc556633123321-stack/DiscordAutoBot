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

const transactionPath = path.join(directory, 'transactions.json');
const first = createJsonGovernanceExecutionTransactionStore({ filePath: transactionPath });
const second = createJsonGovernanceExecutionTransactionStore({ filePath: transactionPath });
assert.equal(first.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-a' }), true);
assert.equal(second.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-b' }), false);
assert.equal(first.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-a' }), true);
assert.equal(second.acquireLock({ guildId: 'guild-a', planFingerprint: 'plan-a', ownerToken: 'owner-b' }), true);
assert.equal(second.releaseLock({ guildId: 'guild-a', ownerToken: 'owner-b' }), true);

fs.rmSync(directory, { recursive: true, force: true });
console.log('JSON governance fail-closed and file-lock tests passed.');
