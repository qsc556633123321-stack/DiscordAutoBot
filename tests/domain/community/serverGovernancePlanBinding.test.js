const assert = require('node:assert/strict');
const {
  APPROVED_PLAN_SCHEMA_VERSION,
  createApprovedGovernancePlan,
  isApprovedPlanFingerprintValid
} = require('../../../src/domain/community/serverGovernanceApprovedPlan');
const { requiredConfirmation } = require('../../../src/domain/community/governanceExecutionTransaction');

function planFor(guildId) {
  return createApprovedGovernancePlan({
    guildId,
    compiledAt: '2026-11-27T00:00:00.000Z',
    compiledBy: 'admin',
    inventoryFingerprint: 'inventory',
    desiredStateFingerprint: 'desired',
    decisionSetFingerprint: 'decisions',
    operations: []
  });
}

const guildAPlan = planFor('guild-a');
const guildBPlan = planFor('guild-b');

assert.equal(APPROVED_PLAN_SCHEMA_VERSION, 2);
assert.notEqual(guildAPlan.planFingerprint, guildBPlan.planFingerprint);
assert.equal(isApprovedPlanFingerprintValid(guildAPlan), true);
assert.equal(isApprovedPlanFingerprintValid({ ...guildAPlan, schemaVersion: 1 }), false);

const confirmation = requiredConfirmation({
  planFingerprint: guildAPlan.planFingerprint,
  guildId: 'guild-a',
  actorId: 'admin-a'
});
assert.notEqual(confirmation, requiredConfirmation({
  planFingerprint: guildAPlan.planFingerprint,
  guildId: 'guild-b',
  actorId: 'admin-a'
}));
assert.notEqual(confirmation, requiredConfirmation({
  planFingerprint: guildAPlan.planFingerprint,
  guildId: 'guild-a',
  actorId: 'admin-b'
}));

console.log('Server governance plan-binding tests passed.');
