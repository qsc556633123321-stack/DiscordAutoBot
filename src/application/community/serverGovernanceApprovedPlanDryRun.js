const { ApprovedOperationType, ApprovedPlanStatus, createApprovedOperation, verifyApprovedGovernancePlan } = require('../../domain/community/serverGovernanceApprovedPlan');
const { GovernanceExecutionFailure, orderOperations } = require('../../domain/community/governanceExecutionTransaction');
const { ExecutionMode } = require('../../domain/community/serverGovernanceExecutionPolicy');
const { isProtectedResource } = require('../../domain/community/channelGovernance');
const { canOrderChannel, projectChannelPositions } = require('../../domain/community/serverGovernanceOrdering');

const summaryKeys = Object.freeze({
  [ApprovedOperationType.CREATE_CATEGORY]: 'created',
  [ApprovedOperationType.CREATE_CHANNEL]: 'created',
  [ApprovedOperationType.MOVE_RESOURCE]: 'moved',
  [ApprovedOperationType.RENAME_RESOURCE]: 'renamed',
  [ApprovedOperationType.UPDATE_PERMISSIONS]: 'permissionChanged',
  [ApprovedOperationType.REORDER_CHANNELS]: 'reordered',
  [ApprovedOperationType.DELETE_CHANNEL]: 'deletedChannels',
  [ApprovedOperationType.DELETE_CATEGORY]: 'deletedCategories'
});

function checkProjectedOrdering(ordering, projected, created, changedSiblingTypes) {
  const inventory = [...projected.values()];
  const hasUniqueIdentity = (id, key) => {
    const matches = inventory.filter((row) => row.canonicalKey === key);
    return matches.length === 1 && matches[0].id === id;
  };
  for (const group of ordering.groups) {
    const parentId = group.parentKey === null ? null : group.parentId ?? created.get(group.parentKey);
    const parent = projected.get(parentId);
    if (group.parentKey !== null && (parent?.type !== 'category' || !hasUniqueIdentity(parentId, group.parentKey))) {
      return GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED;
    }
    const siblings = inventory.filter((row) => row.parentId === parentId && row.orderingType === group.type);
    const ids = [];
    for (const member of group.members) {
      const id = member.id ?? created.get(member.key);
      const row = siblings.find((candidate) => candidate.id === id);
      if (!row || row.type !== group.type || !hasUniqueIdentity(id, member.key) || !canOrderChannel(row)) {
        return GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED;
      }
      ids.push(id);
    }
    // Discord assigns fresh positions after structural changes; the dry run cannot infer them.
    if (changedSiblingTypes.get(parentId)?.has(group.type)) return 'PROJECTED_ORDERING_POSITIONS_UNAVAILABLE';
    try {
      projectChannelPositions(siblings, ids);
    } catch {
      return GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED;
    }
  }
  return null;
}

function checkProjectedStructure(operations, inventory) {
  let projected = new Map(inventory.map((resource) => [resource.id, resource]));
  const created = new Map();
  const changedSiblingTypes = new Map();
  const markChangedSiblings = (parentId, orderingType) => {
    if (!changedSiblingTypes.has(parentId)) changedSiblingTypes.set(parentId, new Set());
    changedSiblingTypes.get(parentId).add(orderingType);
  };
  const type = ApprovedOperationType;
  const failure = GovernanceExecutionFailure;
  for (const operation of operations) {
    const { operationId, type: action, resourceId, canonicalTargetKey, expectedSnapshot } = operation;
    const blocker = (code) => `${code}:${operationId}`;
    if (action === type.REORDER_CHANNELS) {
      const orderingBlocker = checkProjectedOrdering(operation.ordering, projected, created, changedSiblingTypes);
      if (orderingBlocker) return blocker(orderingBlocker);
      continue;
    }
    const creates = action === type.CREATE_CATEGORY || action === type.CREATE_CHANNEL;
    const deletes = action === type.DELETE_CHANNEL || action === type.DELETE_CATEGORY;
    const id = resourceId ?? created.get(canonicalTargetKey);
    const before = projected.get(id);
    if (before && isProtectedResource(before)) return blocker(failure.PROTECTED_RESOURCE);

    if (deletes) {
      if (!resourceId || !before || (before.type === 'category') !== (action === type.DELETE_CATEGORY)) {
        return blocker(failure.RESOURCE_PRECONDITION_FAILED);
      }
      if (action === type.DELETE_CATEGORY && [...projected.values()].some((resource) => resource.parentId === id)) {
        return blocker(failure.UNEXPECTED_CHILD_RESOURCE);
      }
      markChangedSiblings(before.parentId, before.orderingType);
      projected = new Map([...projected].filter(([projectedId]) => projectedId !== id));
      continue;
    }

    if (!expectedSnapshot || (creates
      ? resourceId || !canonicalTargetKey || [...projected.values()].some((resource) => resource.canonicalKey === canonicalTargetKey)
      : !before || before.type !== expectedSnapshot.type || (!resourceId && action !== type.UPDATE_PERMISSIONS))) {
      return blocker(failure.RESOURCE_PRECONDITION_FAILED);
    }

    if (creates || action === type.MOVE_RESOURCE) {
      const targetType = expectedSnapshot.type;
      if (action === type.CREATE_CATEGORY ? targetType !== 'category' :
        !['text', 'voice'].includes(targetType)) return blocker(failure.RESOURCE_PRECONDITION_FAILED);
      const parentKey = expectedSnapshot.parentCanonicalKey;
      let parentId = null;
      if (parentKey) {
        const parents = [...projected.entries()].filter(([, resource]) => resource.type === 'category' && resource.canonicalKey === parentKey);
        if (targetType === 'category' || parents.length !== 1) return blocker('PROJECTED_PARENT_UNRESOLVED');
        const [[resolvedId, parent]] = parents;
        if (isProtectedResource(parent)) return blocker(failure.PROTECTED_RESOURCE);
        parentId = resolvedId;
      }
      if (creates) {
        const projectedId = Symbol(operationId);
        created.set(canonicalTargetKey, projectedId);
        projected.set(projectedId, { ...expectedSnapshot, id: projectedId, canonicalKey: canonicalTargetKey, parentId, orderingType: targetType });
        markChangedSiblings(parentId, targetType);
      } else {
        if (before.parentId !== parentId) {
          markChangedSiblings(before.parentId, before.orderingType);
          markChangedSiblings(parentId, before.orderingType);
        }
        projected.set(id, { ...before, parentId, parentCanonicalKey: parentKey ?? null });
      }
    }
  }
  return null;
}

function dryRunApprovedGovernancePlan({ guildId, planRecord, freshInventory, freshRolesByKey, currentDesiredState, currentDecisions } = {}) {
  const plan = planRecord?.plan;
  const report = (blockers, operations = []) => {
    const summary = { created: 0, moved: 0, renamed: 0, permissionChanged: 0, reordered: 0, deletedChannels: 0, deletedCategories: 0 };
    for (const operation of operations) summary[summaryKeys[operation.type]] += 1;
    const reasons = Object.freeze(blockers);
    const valid = reasons.length === 0;
    return Object.freeze({
      mode: ExecutionMode.DRY_RUN,
      status: valid ? 'VALID' : 'BLOCKED',
      planFingerprint: plan?.guildId === guildId ? plan?.planFingerprint ?? null : null,
      preflight: Object.freeze({ ok: valid, reasons }),
      blockers: reasons,
      operations: Object.freeze(operations),
      summary: Object.freeze(summary),
      writes: 0
    });
  };

  if (!plan) return report(['PLAN_NOT_FOUND']);
  if (!guildId || plan.guildId !== guildId) return report([GovernanceExecutionFailure.PLAN_GUILD_MISMATCH]);
  if (planRecord.storageStatus !== 'ACTIVE') return report([GovernanceExecutionFailure.PLAN_SUPERSEDED]);
  if (!Array.isArray(freshInventory) || !freshRolesByKey || typeof freshRolesByKey !== 'object' ||
      Array.isArray(freshRolesByKey) || !Array.isArray(currentDesiredState?.resources) || !Array.isArray(currentDecisions)) {
    return report(['DRY_RUN_CONTEXT_UNAVAILABLE']);
  }

  const verification = verifyApprovedGovernancePlan({ plan, freshInventory, freshRolesByKey, currentDesiredState, currentDecisions });
  if (verification.status !== 'VALID') return report(verification.blockers);
  const expectedStatus = plan.operations.length ? ApprovedPlanStatus.READY_FOR_EXECUTION_REVIEW : ApprovedPlanStatus.NO_CHANGES;
  const ids = new Set();
  if (plan.status !== expectedStatus || !Array.isArray(plan.blockedReasons) || plan.blockedReasons.length ||
      plan.operations.some(({ operationId, type, dependencies }) => {
        if (typeof operationId !== 'string' || !operationId || ids.has(operationId) ||
            !Object.hasOwn(summaryKeys, type) || !Array.isArray(dependencies)) return true;
        ids.add(operationId);
        return false;
      })) return report([GovernanceExecutionFailure.PLAN_INTEGRITY_FAILED]);

  let ordered;
  try {
    ordered = orderOperations(plan.operations);
  } catch {
    return report([GovernanceExecutionFailure.DEPENDENCY_FAILURE]);
  }
  const projectionBlocker = checkProjectedStructure(ordered, freshInventory);
  if (projectionBlocker) return report([projectionBlocker]);
  // Re-derive presentation metadata that is not covered by the plan fingerprint.
  return report([], ordered.map((operation) => createApprovedOperation(operation)));
}

async function dryRunWithExecutionPreconditions(input, resolveExpectedState, assertCategoryDeletionVisibility) {
  const report = dryRunApprovedGovernancePlan(input);
  if (report.status !== 'VALID') return report;
  const type = ApprovedOperationType;
  const projected = new Map(input.freshInventory.map(row => [row.id, row]));
  const created = new Map();
  const results = [];
  for (const operation of report.operations) {
    const { operationId, resourceId, canonicalTargetKey, type: action } = operation;
    const id = resourceId ?? created.get(canonicalTargetKey);
    if (action === type.REORDER_CHANNELS) continue;
    try {
      if (action === type.DELETE_CHANNEL || action === type.DELETE_CATEGORY) {
        if (action === type.DELETE_CATEGORY) await assertCategoryDeletionVisibility({ guildId: input.guildId });
        projected.set(id, null);
        continue;
      }
      const before = projected.get(id);
      const expected = await resolveExpectedState({ guildId: input.guildId, operation, before, projectedInventory: [...projected.values()].filter(Boolean) });
      const projectedId = id ?? Symbol(operationId);
      if (id == null) created.set(canonicalTargetKey, projectedId);
      projected.set(projectedId, { ...before, ...expected, id: projectedId, canonicalKey: expected.canonicalKey ?? canonicalTargetKey ?? before?.canonicalKey });
      results.push(Object.freeze({ operationId, expected: Object.freeze({ ...expected, ...(typeof expected.parentId === 'symbol' ? { parentId: null } : {}) }) }));
    } catch (error) {
      const categoryMaintenance = ['GOVERNANCE_CATEGORY_PROPAGATION_UNVERIFIED', 'GOVERNANCE_CATEGORY_MAINTENANCE_REQUIRED'].includes(error?.code);
      const reason = categoryMaintenance ? 'GOVERNANCE_CATEGORY_MAINTENANCE_REQUIRED' : 'EXECUTION_PRECONDITION_UNVERIFIED';
      const blockers = Object.freeze([`${reason}:${operationId}`]);
      return Object.freeze({ ...report, status: 'BLOCKED', blockers, preflight: Object.freeze({ ok: false, reasons: blockers }), operations: Object.freeze([]), summary: Object.freeze({}) });
    }
  }
  return Object.freeze({ ...report, expectedStates: Object.freeze(results) });
}

module.exports = { dryRunApprovedGovernancePlan, dryRunWithExecutionPreconditions };
