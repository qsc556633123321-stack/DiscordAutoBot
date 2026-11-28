const assert = require('node:assert/strict');
const { createServerGovernanceExecutionSafetyFeature } = require('../../src/composition/serverGovernanceExecutionSafetyFeature');
const { createApprovedGovernancePlan, createApprovedOperation, inventoryFingerprint, decisionSetFingerprint, desiredStateFingerprint } = require('../../src/domain/community/serverGovernanceApprovedPlan');
const { buildFullGuildDesiredState } = require('../../src/domain/community/serverGovernanceDesiredState');
const { requiredConfirmation } = require('../../src/domain/community/governanceExecutionTransaction');
function transactionStore() { return { acquireLock: () => true, releaseLock: () => {}, findSucceededPlan: () => null, findActiveTransaction: () => null, createTransaction: () => {}, updateTransaction: () => {}, recordAudit: () => {}, recoverInterrupted: () => 0 }; }
function gateway() { return { readInventory: async () => [], readResourceState: async () => null, createCategory: async () => ({}), createChannel: async () => ({}), moveResource: async () => ({}), renameResource: async () => ({}), updatePermissions: async () => ({}), deleteChannel: async () => ({}), deleteCategory: async () => ({}) }; }
const feature = createServerGovernanceExecutionSafetyFeature({ transactionStore: transactionStore(), mutationGateway: gateway(), planStore: { loadLatestPlan: () => null }, decisionStore: { listDecisions: () => [] }, configuration: { executionEnabled: false } });
void feature.serverGovernanceExecutionSafety.execute({ guildId: 'guild', actorId: 'admin', confirmation: 'x' }).then((receipt) => { assert.equal(receipt.status, 'ABORTED'); assert.equal(receipt.finalVerification.code, 'FEATURE_DISABLED'); console.log('Server governance execution safety composition tests passed.'); });
void (async () => {
  const guildId = 'guild', actorId = 'admin';
  const plan = createApprovedGovernancePlan({ guildId, compiledBy: actorId, inventoryFingerprint: inventoryFingerprint([]),
    desiredStateFingerprint: desiredStateFingerprint(buildFullGuildDesiredState()), decisionSetFingerprint: decisionSetFingerprint([]),
    operations: [createApprovedOperation({ operationId: 'create', type: 'CREATE_CHANNEL', expectedSnapshot: { type: 'text', name: 'fixture' } })] });
  let reads = 0, released = 0;
  const configured = createServerGovernanceExecutionSafetyFeature({
    resolveGuild: async () => ({ id: guildId, ownerId: 'other', members: { fetch: async () => ({ id: actorId, permissions: { has: () => ++reads === 1 } }) } }),
    transactionStore: { ...transactionStore(), releaseLock: () => { released++; }, createTransaction: () => assert.fail('unexpected transaction') },
    mutationGateway: { ...gateway(), createChannel: async () => assert.fail('unexpected write') },
    planStore: { loadLatestPlan: () => ({ plan, storageStatus: 'ACTIVE' }) }, decisionStore: { listDecisions: () => [] }, configuration: { executionEnabled: true }
  });
  const receipt = await configured.serverGovernanceExecutionSafety.execute({
    guildId, actorId, confirmation: requiredConfirmation({ guildId, actorId, planFingerprint: plan.planFingerprint })
  });
  assert.equal(receipt.finalVerification.code, 'GOVERNANCE_AUTHORIZATION_REQUIRED');
  assert.equal(reads, 2);
  assert.equal(released, 1);
})();
