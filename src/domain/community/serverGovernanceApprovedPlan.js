const { fingerprint, resourceFingerprint } = require('./serverGovernanceExecutionPolicy');
const { validChannelOrdering } = require('./serverGovernanceOrdering');

const APPROVED_PLAN_SCHEMA_VERSION = 4;
const ApprovedPlanStatus = Object.freeze({ BLOCKED: 'BLOCKED', READY_FOR_EXECUTION_REVIEW: 'READY_FOR_EXECUTION_REVIEW', NO_CHANGES: 'NO_CHANGES' });
const ApprovedOperationType = Object.freeze({ CREATE_CATEGORY: 'CREATE_CATEGORY', CREATE_CHANNEL: 'CREATE_CHANNEL', RENAME_RESOURCE: 'RENAME_RESOURCE', MOVE_RESOURCE: 'MOVE_RESOURCE', UPDATE_PERMISSIONS: 'UPDATE_PERMISSIONS', REORDER_CHANNELS: 'REORDER_CHANNELS', DELETE_CHANNEL: 'DELETE_CHANNEL', DELETE_CATEGORY: 'DELETE_CATEGORY' });
const RollbackClass = Object.freeze({ REVERSIBLE: 'REVERSIBLE', PARTIALLY_REVERSIBLE: 'PARTIALLY_REVERSIBLE', IRREVERSIBLE: 'IRREVERSIBLE' });

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}
function inventoryFingerprint(inventory = []) { return fingerprint([...inventory].map((resource) => ({ ...resourceFingerprint(resource), permissionSummary: [...(resource.permissionSummary || [])].map(stable).sort((left, right) => String(left.id).localeCompare(String(right.id)) || JSON.stringify(left).localeCompare(JSON.stringify(right))), position: resource.position ?? null, orderingType: resource.orderingType ?? null, orderProtected: Boolean(resource.orderProtected), purpose: resource.purpose || null, canonicalKey: resource.canonicalKey || null, owner: resource.owner || 'UNKNOWN', lifecycle: resource.lifecycle || 'unknown', accessProfile: resource.accessProfile || null, accessRoleKey: resource.accessRoleKey || null })).sort((left, right) => String(left.id).localeCompare(String(right.id)))); }
function desiredStateFingerprint(desiredState = {}) { return fingerprint((desiredState.resources || []).map(stable)); }
function decisionSetFingerprint(decisions = []) { return fingerprint((decisions || []).map((decision) => ({ guildId: decision.guildId, resourceId: decision.resourceId, resourceFingerprint: decision.resourceFingerprint, decision: decision.decision, canonicalTargetKey: decision.canonicalTargetKey || null, schemaVersion: decision.schemaVersion })).sort((left, right) => left.resourceId.localeCompare(right.resourceId))); }
function bindPermissionPrincipals({ guildId, permission, rolesByKey } = {}) {
  const blockers = [];
  const bindings = [];
  const usedIds = new Set();
  if (!Array.isArray(permission?.overwrites)) return { bindings, blockers: ['INVALID_PERMISSION_DIRECTIVES'] };
  for (const directive of permission.overwrites) {
    const key = directive?.roleKey;
    if (typeof key !== 'string' || !key) {
      blockers.push('INVALID_PERMISSION_ROLE_KEY');
      continue;
    }
    const resolved = rolesByKey && Object.hasOwn(rolesByKey, key) ? rolesByKey[key] : undefined;
    const ids = Array.isArray(resolved) ? resolved : resolved == null ? [] : [resolved];
    if (!ids.length) {
      blockers.push(`MISSING_PERMISSION_PRINCIPAL:${key}`);
      continue;
    }
    if ((key !== 'admin' && ids.length !== 1) || new Set(ids).size !== ids.length) {
      blockers.push(`AMBIGUOUS_PERMISSION_PRINCIPAL:${key}`);
      continue;
    }
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim() || (key === 'everyone' && id !== guildId)) {
        blockers.push(`INVALID_PERMISSION_PRINCIPAL:${key}`);
      } else if (usedIds.has(id)) {
        blockers.push(`DUPLICATE_PERMISSION_PRINCIPAL:${key}`);
      } else {
        usedIds.add(id);
        bindings.push(Object.freeze({ roleKey: key, id, type: key === 'owner' ? 'member' : 'role' }));
      }
    }
  }
  bindings.sort((left, right) => left.roleKey.localeCompare(right.roleKey) || left.id.localeCompare(right.id));
  return { bindings: Object.freeze(bindings), blockers };
}
function verifyPermissionPrincipalBindings({ guildId, permission, rolesByKey } = {}) {
  if (!Array.isArray(permission?.principalBindings)) return false;
  const { bindings, blockers } = bindPermissionPrincipals({ guildId, permission, rolesByKey });
  return !blockers.length && bindings.length === permission.principalBindings.length && bindings.every(({ roleKey, id, type }, index) => {
    const actual = permission.principalBindings[index];
    return actual?.roleKey === roleKey && actual.id === id && actual.type === type;
  });
}
function hasValidPermissionBindings(guildId, permission) {
  if (!Array.isArray(permission.principalBindings)) return false;
  const rolesByKey = Object.create(null);
  for (const binding of permission.principalBindings) {
    if (typeof binding?.roleKey !== 'string') return false;
    (rolesByKey[binding.roleKey] ??= []).push(binding.id);
  }
  return verifyPermissionPrincipalBindings({ guildId, permission, rolesByKey });
}
function rollbackClass(type) {
  if ([ApprovedOperationType.RENAME_RESOURCE, ApprovedOperationType.MOVE_RESOURCE].includes(type)) return RollbackClass.REVERSIBLE;
  if (type === ApprovedOperationType.UPDATE_PERMISSIONS || type === ApprovedOperationType.CREATE_CATEGORY || type === ApprovedOperationType.CREATE_CHANNEL || type === ApprovedOperationType.REORDER_CHANNELS) return RollbackClass.PARTIALLY_REVERSIBLE;
  return RollbackClass.IRREVERSIBLE;
}
function createApprovedOperation({ operationId, type, resourceId = null, canonicalTargetKey = null, currentSnapshot = null, expectedSnapshot = null, reason, humanDecisionEvidence = null, dependencies = [], permission = null, replacementEvidence = null, ordering = null } = {}) {
  const rollback = rollbackClass(type);
  if (permission?.overwrites?.length === 0 && !Object.hasOwn(permission, 'principalBindings')) permission = Object.freeze({ ...permission, principalBindings: Object.freeze([]) });
  if (ordering) ordering = Object.freeze({ groups: Object.freeze(ordering.groups.map(group => Object.freeze({ ...group, members: Object.freeze(group.members.map(member => Object.freeze({ ...member }))) }))) });
  return Object.freeze({ operationId, type, resourceId, canonicalTargetKey, currentSnapshot: currentSnapshot ? Object.freeze({ ...currentSnapshot }) : null, expectedSnapshot: expectedSnapshot ? Object.freeze({ ...expectedSnapshot }) : null, reason, humanDecisionEvidence, dependencies: Object.freeze([...new Set(dependencies)].sort()), destructive: [ApprovedOperationType.DELETE_CHANNEL, ApprovedOperationType.DELETE_CATEGORY].includes(type), reversible: rollback === RollbackClass.REVERSIBLE, rollbackClass: rollback, rollbackMetadata: Object.freeze({ previousName: currentSnapshot?.name || null, previousParentId: currentSnapshot?.parentId || null, previousPermissions: currentSnapshot?.permissionSummary || [], resourceId, resourceType: currentSnapshot?.type || expectedSnapshot?.type || null }), permission, replacementEvidence, ...(ordering ? { ordering } : {}) });
}
function logicalOperation({ operationId, type, resourceId, canonicalTargetKey, currentSnapshot, expectedSnapshot, reason, humanDecisionEvidence, dependencies, permission, replacementEvidence, ordering }) {
  return { operationId, type, resourceId, canonicalTargetKey, currentSnapshot, expectedSnapshot, reason, humanDecisionEvidence, dependencies, permission, replacementEvidence, ordering };
}
function createApprovedGovernancePlan({ guildId, compiledAt, compiledBy, inventoryFingerprint: inventory, desiredStateFingerprint: desired, decisionSetFingerprint: decisions, operations = [], blockedReasons = [] } = {}) {
  // The compiler already supplies a deterministic safety order; preserve it so
  // irreversible deletes cannot move ahead of reversible work by identifier.
  const normalizedOperations = [...operations];
  const logical = normalizedOperations.map(logicalOperation);
  const planFingerprint = fingerprint({ schemaVersion: APPROVED_PLAN_SCHEMA_VERSION, guildId, inventory, desired, decisions, operations: logical });
  const status = blockedReasons.length ? ApprovedPlanStatus.BLOCKED : normalizedOperations.length ? ApprovedPlanStatus.READY_FOR_EXECUTION_REVIEW : ApprovedPlanStatus.NO_CHANGES;
  const summary = normalizedOperations.reduce((result, operation) => ({ ...result, [operation.type]: (result[operation.type] || 0) + 1 }), {});
  return Object.freeze({ schemaVersion: APPROVED_PLAN_SCHEMA_VERSION, guildId, compiledAt, compiledBy, inventoryFingerprint: inventory, desiredStateFingerprint: desired, decisionSetFingerprint: decisions, planFingerprint, summary: Object.freeze(summary), operations: Object.freeze(normalizedOperations), blockedReasons: Object.freeze([...new Set(blockedReasons)].sort()), status });
}
function isApprovedPlanFingerprintValid(plan) {
  if (plan?.schemaVersion !== APPROVED_PLAN_SCHEMA_VERSION || !Array.isArray(plan.operations)) return false;
  if (plan.operations.some((operation) => !operation || (operation.permission != null && !hasValidPermissionBindings(plan.guildId, operation.permission)))) return false;
  const ordering = plan.operations.filter(operation => operation.type === ApprovedOperationType.REORDER_CHANNELS);
  if (ordering.length > 1 || ordering.some(operation => !validChannelOrdering(operation.ordering) || operation.resourceId !== null || operation.canonicalTargetKey !== null || operation.permission !== null)) return false;
  const operations = plan.operations.map(logicalOperation);
  return plan.planFingerprint === fingerprint({ schemaVersion: plan.schemaVersion, guildId: plan.guildId, inventory: plan.inventoryFingerprint, desired: plan.desiredStateFingerprint, decisions: plan.decisionSetFingerprint, operations });
}
function verifyApprovedGovernancePlan({ plan, freshInventory, freshRolesByKey, currentDesiredState, currentDecisions } = {}) {
  const blockers = [];
  if (!plan) blockers.push('PLAN_NOT_FOUND');
  else {
    if (!isApprovedPlanFingerprintValid(plan)) blockers.push('PLAN_INTEGRITY_FAILED');
    else if (plan.operations.some(({ permission }) => permission && !verifyPermissionPrincipalBindings({ guildId: plan.guildId, permission, rolesByKey: freshRolesByKey }))) blockers.push('PLAN_PRINCIPALS_CHANGED');
    if (inventoryFingerprint(freshInventory) !== plan.inventoryFingerprint) blockers.push('PLAN_STALE');
    if (desiredStateFingerprint(currentDesiredState) !== plan.desiredStateFingerprint) blockers.push('PLAN_OBSOLETE');
    if (decisionSetFingerprint(currentDecisions) !== plan.decisionSetFingerprint) blockers.push('PLAN_DECISIONS_CHANGED');
    if (plan.status === ApprovedPlanStatus.BLOCKED) blockers.push('PLAN_BLOCKED');
  }
  return Object.freeze({ status: blockers.length ? 'BLOCKED' : 'VALID', blockers: Object.freeze(blockers) });
}

module.exports = { APPROVED_PLAN_SCHEMA_VERSION, ApprovedPlanStatus, ApprovedOperationType, RollbackClass, bindPermissionPrincipals, createApprovedGovernancePlan, createApprovedOperation, decisionSetFingerprint, desiredStateFingerprint, inventoryFingerprint, isApprovedPlanFingerprintValid, verifyApprovedGovernancePlan, verifyPermissionPrincipalBindings };
