const assert = require('node:assert/strict');
const {
  APPROVED_PLAN_SCHEMA_VERSION,
  bindPermissionPrincipals,
  createApprovedGovernancePlan,
  createApprovedOperation,
  isApprovedPlanFingerprintValid,
  verifyPermissionPrincipalBindings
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

// V4 binds raw ordering metadata and the declared member sequence.
assert.equal(APPROVED_PLAN_SCHEMA_VERSION, 4);
assert.notEqual(guildAPlan.planFingerprint, guildBPlan.planFingerprint);
assert.equal(isApprovedPlanFingerprintValid(guildAPlan), true);
assert.equal(isApprovedPlanFingerprintValid({ ...guildAPlan, schemaVersion: 3 }), false);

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

const directives = { overwrites: ['everyone', 'owner', 'mod', 'admin'].map((roleKey) => ({ roleKey, allow: [], deny: [] })) };
const guildId = 'guild-a';
const rolesByKey = { everyone: guildId, owner: 'owner-a', mod: 'mod-a', admin: ['admin-b', 'admin-a'] };
function bind(overrides = {}) { return bindPermissionPrincipals({ guildId, permission: directives, rolesByKey: { ...rolesByKey, ...overrides } }); }
const { bindings, blockers } = bind();
assert.deepEqual(blockers, []);
assert.deepEqual(bindings, [
  { roleKey: 'admin', id: 'admin-a', type: 'role' },
  { roleKey: 'admin', id: 'admin-b', type: 'role' },
  { roleKey: 'everyone', id: 'guild-a', type: 'role' },
  { roleKey: 'mod', id: 'mod-a', type: 'role' },
  { roleKey: 'owner', id: 'owner-a', type: 'member' }
]);
assert.equal(Object.isFrozen(bindings), true);
assert.ok(bindings.every(Object.isFrozen));
assert.deepEqual(bind({ mod: ['mod-a', 'mod-b'] }).blockers, ['AMBIGUOUS_PERMISSION_PRINCIPAL:mod']);
assert.deepEqual(bind({ admin: ['admin-a', 'admin-a'] }).blockers, ['AMBIGUOUS_PERMISSION_PRINCIPAL:admin']);
assert.deepEqual(bind({ mod: 'admin-a' }).blockers, ['DUPLICATE_PERMISSION_PRINCIPAL:admin']);
assert.deepEqual(bind({ everyone: 'guild-b' }).blockers, ['INVALID_PERMISSION_PRINCIPAL:everyone']);
assert.deepEqual(bind({ owner: '' }).blockers, ['INVALID_PERMISSION_PRINCIPAL:owner']);
assert.deepEqual(bind({ owner: null }).blockers, ['MISSING_PERMISSION_PRINCIPAL:owner']);

const permission = { ...directives, principalBindings: bindings };
assert.equal(verifyPermissionPrincipalBindings({ guildId, permission, rolesByKey: { ...rolesByKey, admin: ['admin-a', 'admin-b'], guest: 'unused' } }), true);
assert.equal(verifyPermissionPrincipalBindings({ guildId, permission, rolesByKey: { ...rolesByKey, owner: 'owner-b' } }), false);
assert.equal(verifyPermissionPrincipalBindings({ guildId, permission }), false);

function planWithPermission(value) {
  return createApprovedGovernancePlan({ guildId, operations: [createApprovedOperation({ operationId: 'update', type: 'UPDATE_PERMISSIONS', permission: value })] });
}
const boundPlan = planWithPermission(permission);
assert.equal(isApprovedPlanFingerprintValid(JSON.parse(JSON.stringify(boundPlan))), true);
assert.equal(isApprovedPlanFingerprintValid(planWithPermission(directives)), false);
const changed = { ...permission, principalBindings: bind({ owner: 'owner-b' }).bindings };
assert.notEqual(planWithPermission(changed).planFingerprint, boundPlan.planFingerprint);
assert.equal(isApprovedPlanFingerprintValid({ ...boundPlan, operations: [{ ...boundPlan.operations[0], permission: changed }] }), false);
assert.equal(isApprovedPlanFingerprintValid(planWithPermission({ ...permission, principalBindings: bindings.map((row) => row.roleKey === 'owner' ? { ...row, type: 'role' } : row) })), false);

console.log('Server governance plan-binding tests passed.');
