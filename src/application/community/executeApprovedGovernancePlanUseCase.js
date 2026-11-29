const crypto = require('node:crypto');
const { isProtectedResource } = require('../../domain/community/channelGovernance');
const { ApprovedOperationType, ApprovedPlanStatus, inventoryFingerprint, isApprovedPlanFingerprintValid, verifyApprovedGovernancePlan } = require('../../domain/community/serverGovernanceApprovedPlan');
const { GovernanceExecutionFailure, GovernanceOperationState, GovernanceTransactionState, createExecutionReceipt, orderOperations, requiredConfirmation, requiredDeleteConfirmation } = require('../../domain/community/governanceExecutionTransaction');
const { assertGovernanceExecutionTransactionStore } = require('./ports/GovernanceExecutionTransactionStore');
const { assertGovernancePlanExecutionGateway, supportsChannelOrdering } = require('./ports/GovernancePlanExecutionGateway');

function now() { return new Date().toISOString(); }
function failure(code, detail = null) { return Object.freeze({ code, detail }); }
function stable(value) { if (Array.isArray(value)) return value.map(stable).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))); if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])])); return value; }
function same(value, expected) { return JSON.stringify(stable(value)) === JSON.stringify(stable(expected)); }
function matches(current, expected, requiredId = null) {
  if (!expected || !current) return !expected && Boolean(current);
  if (requiredId !== null && current.id !== requiredId) return false;
  for (const key of ['id', 'type', 'name', 'parentId', 'parentCanonicalKey', 'canonicalKey', 'permissionSummary', 'permissionsSynced', 'owner', 'lifecycle', 'purpose']) {
    if (!Object.prototype.hasOwnProperty.call(expected, key)) continue;
    if (!Object.prototype.hasOwnProperty.call(current, key) || !same(current[key], expected[key])) return false;
  }
  return true;
}
function postMatches(operation, current, resourceId) { return matches(current, operation.expectedSnapshot || {}, resourceId); }
function isIrreversible(operation) { return [ApprovedOperationType.DELETE_CHANNEL, ApprovedOperationType.DELETE_CATEGORY].includes(operation.type); }
function transactionId(plan) { return `gov-tx-${plan.planFingerprint}-${Date.now()}`; }
async function invoke(gateway, operation, guildId, createdIds, verifiedTarget) {
  const resourceId = operation.resourceId || createdIds.get(operation.canonicalTargetKey);
  if (operation.type === ApprovedOperationType.CREATE_CATEGORY) return gateway.createCategory({ guildId, operation, verifiedTarget });
  if (operation.type === ApprovedOperationType.CREATE_CHANNEL) return gateway.createChannel({ guildId, operation, verifiedTarget, parentResourceId: createdIds.get(operation.expectedSnapshot?.parentCanonicalKey) || null });
  if (operation.type === ApprovedOperationType.MOVE_RESOURCE) return gateway.moveResource({ guildId, resourceId, operation, verifiedTarget, parentResourceId: createdIds.get(operation.expectedSnapshot?.parentCanonicalKey) || null });
  if (operation.type === ApprovedOperationType.RENAME_RESOURCE) return gateway.renameResource({ guildId, resourceId, operation });
  if (operation.type === ApprovedOperationType.UPDATE_PERMISSIONS) return gateway.updatePermissions({ guildId, resourceId, operation, verifiedTarget });
  if (operation.type === ApprovedOperationType.DELETE_CHANNEL) return gateway.deleteChannel({ guildId, resourceId, operation, verifiedBefore: verifiedTarget });
  if (operation.type === ApprovedOperationType.DELETE_CATEGORY) return gateway.deleteCategory({ guildId, resourceId, operation, verifiedBefore: verifiedTarget });
  throw Object.assign(new Error('Unsupported governance operation'), { writeNotApplied: true });
}
async function rollback(gateway, guildId, completed, checkpoint) {
  const results = [];
  for (const item of [...completed].reverse()) {
    const { operation, resourceId, before, after } = item;
    if (isIrreversible(operation)) continue;
    if (operation.type === ApprovedOperationType.REORDER_CHANNELS) {
      results.push(Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.ROLLBACK_FAILED, failure: failure('ORDERING_REQUIRES_MANUAL_REVIEW') }));
      break;
    }
    const created = [ApprovedOperationType.CREATE_CATEGORY, ApprovedOperationType.CREATE_CHANNEL].includes(operation.type);
    const markDispatch = async () => {
      checkpoint({ operationId: operation.operationId, resourceId, before: after, expected: before, phase: 'ROLLBACK_DISPATCHED' });
      if (gateway.recheckBeforeMutation && !matches(await gateway.readResourceState({ guildId, resourceId }), after, resourceId)) {
        throw new Error('RESOURCE_EXTERNALLY_CHANGED_BEFORE_COMPENSATION');
      }
    };
    try {
      if (created) {
        const current = await gateway.readResourceState({ guildId, resourceId });
        if (!matches(current, after, resourceId) || await gateway.proveCreatedResourceUnused?.({ guildId, resourceId, after }) !== true) throw new Error('CREATED_RESOURCE_REQUIRES_MANUAL_REVIEW');
        await markDispatch();
        if (operation.type === ApprovedOperationType.CREATE_CATEGORY) await gateway.deleteCategory({ guildId, resourceId, operation }); else await gateway.deleteChannel({ guildId, resourceId, operation });
      } else {
        const current = await gateway.readResourceState({ guildId, resourceId });
        if (!matches(current, after)) throw new Error('RESOURCE_EXTERNALLY_CHANGED');
        if ([ApprovedOperationType.MOVE_RESOURCE, ApprovedOperationType.UPDATE_PERMISSIONS].includes(operation.type)) {
          await gateway.assertCompensationAccess?.({ guildId, before, current });
        }
        await markDispatch();
        if (operation.type === ApprovedOperationType.RENAME_RESOURCE) await gateway.renameResource({ guildId, resourceId, operation: { ...operation, expectedSnapshot: before } });
        else if (operation.type === ApprovedOperationType.MOVE_RESOURCE) await gateway.moveResource({ guildId, resourceId, operation: { ...operation, expectedSnapshot: before }, parentResourceId: before.parentId, verifiedTarget: before });
        else if (operation.type === ApprovedOperationType.UPDATE_PERMISSIONS) await gateway.updatePermissions({ guildId, resourceId, operation: { ...operation, expectedSnapshot: before }, verifiedTarget: before });
      }
      const restored = await gateway.readResourceState({ guildId, resourceId });
      if (created ? restored !== null : !matches(restored, before, resourceId)) throw new Error('ROLLBACK_READBACK_MISMATCH');
      results.push(Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.ROLLED_BACK }));
      checkpoint(null, results);
    } catch (error) {
      results.push(Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.ROLLBACK_FAILED, failure: failure(GovernanceExecutionFailure.ROLLBACK_FAILED, error.message) }));
      break;
    }
  }
  return Object.freeze(results);
}
function createExecuteApprovedGovernancePlanUseCase({ transactionStore, mutationGateway, executionEnabled = false } = {}) {
  assertGovernanceExecutionTransactionStore(transactionStore); assertGovernancePlanExecutionGateway(mutationGateway);
  return Object.freeze({ async execute({ guildId, actorId, planRecord, confirmation, deleteConfirmation, freshDesiredState, freshDecisions, readApprovalContext, validateApprovedPlan }) {
    const plan = planRecord?.plan; const startedAt = now();
    const abort = (code) => createExecutionReceipt({ transactionId: null, guildId, planFingerprint: plan?.planFingerprint || null, actorId, startedAt, finishedAt: now(), status: GovernanceTransactionState.ABORTED, finalVerification: failure(code) });
    if (!executionEnabled) return abort(GovernanceExecutionFailure.FEATURE_DISABLED);
    if (!plan || plan.status !== ApprovedPlanStatus.READY_FOR_EXECUTION_REVIEW) return abort(GovernanceExecutionFailure.PLAN_STALE);
    if (plan.guildId !== guildId) return abort(GovernanceExecutionFailure.PLAN_GUILD_MISMATCH);
    if (!isApprovedPlanFingerprintValid(plan)) return abort(GovernanceExecutionFailure.PLAN_INTEGRITY_FAILED);
    if (planRecord.storageStatus !== 'ACTIVE') return abort(GovernanceExecutionFailure.PLAN_SUPERSEDED);
    if (confirmation !== requiredConfirmation({ planFingerprint: plan.planFingerprint, guildId, actorId })) return abort(GovernanceExecutionFailure.CONFIRMATION_MISMATCH);
    const deleteTargets = plan.operations.filter(isIrreversible).map((operation) => `${operation.operationId}:${operation.resourceId || operation.canonicalTargetKey}`);
    if (deleteTargets.length && deleteConfirmation !== requiredDeleteConfirmation({ planFingerprint: plan.planFingerprint, guildId, actorId, deleteTargets })) return abort(GovernanceExecutionFailure.DELETE_CONFIRMATION_MISMATCH);
    if (transactionStore.findSucceededPlan({ guildId, planFingerprint: plan.planFingerprint })) return abort(GovernanceExecutionFailure.PLAN_ALREADY_EXECUTED);
    if (transactionStore.findActiveTransaction({ guildId })) return abort(GovernanceExecutionFailure.EXECUTION_LOCKED);
    let ordered;
    try { ordered = orderOperations(plan.operations); } catch (error) { return abort(GovernanceExecutionFailure.DEPENDENCY_FAILURE); }
    if (ordered.some(operation => operation.type === ApprovedOperationType.REORDER_CHANNELS) && !supportsChannelOrdering(mutationGateway)) return abort('ORDERING_UNAVAILABLE');
    const ownerToken = crypto.randomUUID();
    if (!transactionStore.acquireLock({ guildId, planFingerprint: plan.planFingerprint, ownerToken })) return abort(GovernanceExecutionFailure.EXECUTION_LOCKED);
    let verification, approvedInventory;
    try {
      if (transactionStore.findReviewedPlan?.({ guildId, planFingerprint: plan.planFingerprint })) {
        transactionStore.releaseLock({ guildId, ownerToken });
        return abort('PLAN_REVIEWED_DO_NOT_REPLAY');
      }
      if (transactionStore.findSucceededPlan({ guildId, planFingerprint: plan.planFingerprint })) {
        transactionStore.releaseLock({ guildId, ownerToken });
        return abort(GovernanceExecutionFailure.PLAN_ALREADY_EXECUTED);
      }
      if (transactionStore.findActiveTransaction({ guildId })) {
        transactionStore.releaseLock({ guildId, ownerToken });
        return abort(GovernanceExecutionFailure.EXECUTION_LOCKED);
      }
      const freshInventory = approvedInventory = await mutationGateway.readInventory({ guildId });
      if (readApprovalContext) {
        const latest = await readApprovalContext();
        if (latest.planRecord?.storageStatus !== 'ACTIVE' || latest.planRecord.plan?.planFingerprint !== plan.planFingerprint ||
            !isApprovedPlanFingerprintValid(latest.planRecord.plan)) {
          transactionStore.releaseLock({ guildId, ownerToken });
          return abort(GovernanceExecutionFailure.PLAN_SUPERSEDED);
        }
        freshDecisions = latest.decisions;
      }
      const freshRolesByKey = await mutationGateway.readRolesByKey?.({ guildId });
      verification = verifyApprovedGovernancePlan({ plan, freshInventory, freshRolesByKey, currentDesiredState: freshDesiredState, currentDecisions: freshDecisions });
      if (verification.status === 'VALID' && validateApprovedPlan) {
        verification = await validateApprovedPlan({ guildId, planRecord, freshInventory, freshRolesByKey, currentDesiredState: freshDesiredState, currentDecisions: freshDecisions });
      }
      if (verification.status === 'VALID' && readApprovalContext) {
        const latest = await readApprovalContext();
        verification = latest.planRecord?.storageStatus === 'ACTIVE' && latest.planRecord.plan?.planFingerprint === plan.planFingerprint &&
          isApprovedPlanFingerprintValid(latest.planRecord.plan)
          ? verifyApprovedGovernancePlan({ plan, freshInventory, freshRolesByKey, currentDesiredState: freshDesiredState, currentDecisions: latest.decisions })
          : { status: 'BLOCKED', blockers: [GovernanceExecutionFailure.PLAN_SUPERSEDED] };
      }
    } catch (error) {
      transactionStore.releaseLock({ guildId, ownerToken });
      return abort(error?.code === 'GOVERNANCE_AUTHORIZATION_REQUIRED' ? error.code : GovernanceExecutionFailure.PLAN_STALE);
    }
    if (verification.status !== 'VALID') { transactionStore.releaseLock({ guildId, ownerToken }); return abort(verification.blockers[0]); }
    const id = transactionId(plan); const transaction = { transactionId: id, guildId, planFingerprint: plan.planFingerprint, actorId, ownerToken, status: GovernanceTransactionState.LOCKED, startedAt, operations: [] };
    try {
      transactionStore.createTransaction({ transaction });
      transactionStore.recordAudit({ guildId, transactionId: id, planFingerprint: plan.planFingerprint, actorId, event: 'LOCKED', timestamp: now() });
    } catch (error) {
      transactionStore.releaseLock({ guildId, ownerToken });
      throw error;
    }
    const completed = []; const operationResults = []; const createdIds = new Map(); const expectedStates = new Map(); let irreversibleEntered = false;
    let pendingWrite = null;
    try {
      transactionStore.updateTransaction({ transactionId: id, patch: { status: GovernanceTransactionState.EXECUTING } });
      for (const operation of ordered) {
        if (operation.type === ApprovedOperationType.REORDER_CHANNELS) {
          const startedAt = now();
          let ordering;
          try {
            ordering = await mutationGateway.prepareChannelOrdering({ guildId, operation, createdIds });
          } catch (error) {
            throw Object.assign(new Error('Ordering prerequisites unavailable', { cause: error }), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, requiresReview: true, operation, observed: error?.observed });
          }
          const expectedInventory = new Map(approvedInventory.map(row => [row.id, row]));
          for (const { resourceId, after } of completed) {
            expectedInventory.set(resourceId, after);
          }
          if (inventoryFingerprint(ordering.before) !== inventoryFingerprint([...expectedInventory.values()].filter(Boolean))) {
            throw Object.assign(new Error('Ordering inventory changed since approval'), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, requiresReview: true, operation, observed: ordering.before });
          }
          const intent = { operationId: operation.operationId, type: operation.type, ordering, phase: 'DISPATCHED' };
          transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite: intent, operations: [...operationResults, { operationId: operation.operationId, state: GovernanceOperationState.RUNNING, startedAt }] } });
          pendingWrite = intent;
          // The gateway re-reads the complete inventory before submitting the batch.
          await mutationGateway.applyChannelOrdering({ guildId, ordering });
          pendingWrite = { ...intent, phase: 'AWAITING_VERIFICATION' };
          transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite } });
          const verification = await mutationGateway.verifyChannelOrdering({ guildId, ordering });
          if (verification?.matches !== true) {
            throw Object.assign(new Error('Ordering postcondition failed'), { operation, code: GovernanceExecutionFailure.POSTCONDITION_FAILED, requiresReview: true, observed: verification?.observed });
          }
          operationResults.push(Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.SUCCEEDED, startedAt, finishedAt: now() }));
          if (ordering.positions.length) completed.push({ operation });
          transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite: null, operations: [...operationResults], ...(ordering.positions.length ? { orderingEvidence: intent } : {}) } });
          pendingWrite = null;
          continue;
        }
        if (isIrreversible(operation) && !irreversibleEntered) { irreversibleEntered = true; transactionStore.recordAudit({ guildId, transactionId: id, planFingerprint: plan.planFingerprint, actorId, event: 'IRREVERSIBLE_PHASE_ENTERED', timestamp: now() }); }
        const resourceId = operation.resourceId || createdIds.get(operation.canonicalTargetKey) || null;
        const before = resourceId ? await mutationGateway.readResourceState({ guildId, resourceId }) : null;
        const expectedBefore = expectedStates.get(resourceId) || operation.currentSnapshot;
        if (resourceId && !matches(before, expectedBefore, resourceId)) throw Object.assign(new Error('precondition'), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, operation, requiresReview: true, observed: before });
        if (isIrreversible(operation)) {
          if (isProtectedResource(before || {})) throw Object.assign(new Error('protected'), { code: GovernanceExecutionFailure.PROTECTED_RESOURCE, operation });
          if (operation.type === ApprovedOperationType.DELETE_CATEGORY && (await mutationGateway.readInventory({ guildId })).some((resource) => resource.parentId === resourceId)) throw Object.assign(new Error('children'), { code: GovernanceExecutionFailure.UNEXPECTED_CHILD_RESOURCE, operation });
        }
        const expected = !isIrreversible(operation) && mutationGateway.resolveExpectedState
          ? await mutationGateway.resolveExpectedState({ guildId, operation, before })
          : operation.expectedSnapshot;
        const intent = { operationId: operation.operationId, type: operation.type, canonicalTargetKey: operation.canonicalTargetKey, resourceId, before, expected, phase: 'DISPATCHED' };
        transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite: intent, operations: [...operationResults, Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.RUNNING, startedAt: now() })] } });
        pendingWrite = intent;
        if (mutationGateway.recheckBeforeMutation && resourceId) {
          const current = await mutationGateway.readResourceState({ guildId, resourceId });
          if (!matches(current, before, resourceId)) {
            throw Object.assign(new Error('Resource changed before dispatch'), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, requiresReview: true, writeNotApplied: true, observed: current });
          }
        }
        if (mutationGateway.recheckBeforeMutation && !isIrreversible(operation)) {
          let refreshed;
          try { refreshed = await mutationGateway.resolveExpectedState({ guildId, operation, before }); }
          catch (error) {
            throw Object.assign(new Error('Write prerequisites became unavailable: ' + error.message), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, requiresReview: true, writeNotApplied: true });
          }
          if (!same(expected, refreshed)) {
            throw Object.assign(new Error('Resolved write prerequisites changed'), { code: GovernanceExecutionFailure.RESOURCE_PRECONDITION_FAILED, requiresReview: true, writeNotApplied: true, observed: refreshed });
          }
        }
        const result = await invoke(mutationGateway, operation, guildId, createdIds, isIrreversible(operation) ? before : mutationGateway.resolveExpectedState ? expected : undefined);
        const resultingResourceId = result?.resourceId || resourceId;
        pendingWrite = { ...intent, resourceId: resultingResourceId, phase: 'AWAITING_VERIFICATION' };
        transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite } });
        if ([ApprovedOperationType.CREATE_CATEGORY, ApprovedOperationType.CREATE_CHANNEL].includes(operation.type)) createdIds.set(operation.canonicalTargetKey, resultingResourceId);
        const after = await mutationGateway.readResourceState({ guildId, resourceId: resultingResourceId });
        if (isIrreversible(operation) && after !== null) throw Object.assign(new Error('delete postcondition'), { code: GovernanceExecutionFailure.POSTCONDITION_FAILED, operation });
        if (!isIrreversible(operation) && !postMatches({ expectedSnapshot: expected }, after, resultingResourceId)) throw Object.assign(new Error('postcondition'), { code: GovernanceExecutionFailure.POSTCONDITION_FAILED, operation, observed: after });
        expectedStates.set(resultingResourceId, after || expectedBefore);
        const operationResult = Object.freeze({ operationId: operation.operationId, state: GovernanceOperationState.SUCCEEDED, startedAt: now(), finishedAt: now(), resultingResourceId });
        operationResults.push(operationResult);
        completed.push({ operation, resourceId: resultingResourceId, before, after });
        transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite: null, operations: [...operationResults],
          ...(isIrreversible(operation) ? { irreversibleOperationsCompleted: completed.filter(item => isIrreversible(item.operation)).map(item => item.operation.operationId) } : {}) } });
        pendingWrite = null;
      }
      const receipt = createExecutionReceipt({ transactionId: id, guildId, planFingerprint: plan.planFingerprint, actorId, startedAt, finishedAt: now(), status: GovernanceTransactionState.SUCCEEDED, operationResults, irreversibleOperationsCompleted: completed.filter((item) => isIrreversible(item.operation)).map((item) => item.operation.operationId), finalVerification: Object.freeze({ status: 'VERIFIED' }), auditReference: id });
      transactionStore.updateTransaction({ transactionId: id, patch: { status: receipt.status, receipt } }); return receipt;
    } catch (error) {
      if (error?.requiresReview || (pendingWrite && (pendingWrite.phase === 'AWAITING_VERIFICATION' || error?.writeNotApplied !== true))) {
        const status = 'INTERRUPTED_REQUIRES_REVIEW';
        const receipt = createExecutionReceipt({ transactionId: id, guildId, planFingerprint: plan.planFingerprint, actorId, startedAt, finishedAt: now(), status, operationResults, irreversibleOperationsCompleted: completed.filter(item => isIrreversible(item.operation)).map(item => item.operation.operationId), finalVerification: failure(error.requiresReview ? error.code : 'WRITE_OUTCOME_UNCONFIRMED'), auditReference: id });
        transactionStore.updateTransaction({ transactionId: id, patch: { status, pendingWrite, reviewEvidence: { observed: error.observed ?? null, operationId: error.operation?.operationId ?? pendingWrite?.operationId ?? null }, receipt } });
        return receipt;
      }
      const failureCode = error.code || GovernanceExecutionFailure.DISCORD_WRITE_FAILED; operationResults.push(Object.freeze({ operationId: error.operation?.operationId || null, state: GovernanceOperationState.FAILED, failure: failure(failureCode, error.message), finishedAt: now() }));
      transactionStore.updateTransaction({ transactionId: id, patch: { status: GovernanceTransactionState.ROLLING_BACK, pendingWrite: null } });
      const rollbackResults = await rollback(mutationGateway, guildId, completed, (pendingWrite, results) => transactionStore.updateTransaction({ transactionId: id, patch: { pendingWrite, ...(results ? { rollbackResults: [...results] } : {}) } })); const irreversible = completed.filter((item) => isIrreversible(item.operation)).map((item) => item.operation.operationId);
      const rollbackFailed = rollbackResults.some((item) => item.state === GovernanceOperationState.ROLLBACK_FAILED);
      const status = irreversible.length || rollbackFailed ? GovernanceTransactionState.PARTIAL_ROLLBACK : GovernanceTransactionState.ROLLED_BACK;
      const receipt = createExecutionReceipt({ transactionId: id, guildId, planFingerprint: plan.planFingerprint, actorId, startedAt, finishedAt: now(), status, operationResults, rollbackResults, irreversibleOperationsCompleted: irreversible, finalVerification: failure(failureCode), auditReference: id }); transactionStore.updateTransaction({ transactionId: id, patch: { status, receipt } }); return receipt;
    } finally { transactionStore.releaseLock({ guildId, ownerToken }); }
  }, recoverInterrupted({ guildId }) { return transactionStore.recoverInterrupted({ guildId }); } });
}
module.exports = { createExecuteApprovedGovernancePlanUseCase };
