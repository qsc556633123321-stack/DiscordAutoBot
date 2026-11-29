const { assertGovernanceAdministrator } = require('../../src/composition/serverGovernanceExecutionSafetyFeature');
const { createServerGovernanceApprovedPlanFeature } = require('../../src/composition/serverGovernanceApprovedPlanFeature');
const { createServerGovernanceReviewFeature } = require('../../src/composition/serverGovernanceReviewFeature');
const { createJsonGovernanceExecutionTransactionStore } = require('../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { requiredConfirmation, requiredDeleteConfirmation } = require('../../src/domain/community/governanceExecutionTransaction');
const { createRestGovernanceGuildResolver } = require('./governance-execution');

function workflowError(code) { return Object.assign(new Error(code), { code }); }

function receiptSummary(transaction) {
  const receipt = transaction.receipt;
  const steps = rows => (rows ?? []).map(row => ({ operationId: row.operationId, state: row.state,
    resultingResourceId: row.resultingResourceId, startedAt: row.startedAt, finishedAt: row.finishedAt, failure: row.failure?.code }));
  return { transactionId: transaction.transactionId, status: transaction.status, planFingerprint: transaction.planFingerprint,
    startedAt: transaction.startedAt, finishedAt: receipt?.finishedAt,
    operationResults: steps(receipt?.operationResults ?? transaction.operations), rollbackResults: steps(receipt?.rollbackResults ?? transaction.rollbackResults),
    pendingOperationId: transaction.pendingWrite?.operationId,
    irreversibleOperationsCompleted: receipt?.irreversibleOperationsCompleted ?? transaction.irreversibleOperationsCompleted ?? [], verificationCode: receipt?.finalVerification?.code };
}

function createGovernanceWorkflow({ request, resolveGuild = createRestGovernanceGuildResolver(request),
  createPlans = createServerGovernanceApprovedPlanFeature, createReview = createServerGovernanceReviewFeature,
  transactions = createJsonGovernanceExecutionTransactionStore() } = {}) {
  return async function perform({ guildId, actorId, action, input }) {
    const scope = { guildId, actorId };
    await assertGovernanceAdministrator(resolveGuild, scope);
    const dependency = { resolveGuild, transactionStore: transactions };
    const plans = createPlans(dependency).serverGovernanceApprovedPlan;
    const review = createReview(dependency).serverGovernanceReview;
    const active = () => plans.latest(scope)?.plan ?? null;
    switch (action) {
      case 'inspect': {
        const { preview } = await review.inspect(scope);
        return { preview, activePlan: active() };
      }
      case 'reconcile': {
        const { preview } = await review.inspect(scope);
        const reconciliationPlan = await plans.previewPlan(scope);
        return { preview, activePlan: active(), reconciliationPlan };
      }
      case 'decide': {
        const { resourceId, decision, canonicalTargetKey } = input;
        if (typeof resourceId !== 'string' || !/^[0-9]{17,20}$/.test(resourceId) ||
          !['KEEP', 'DELETE', 'ADOPT_CANONICAL', 'IGNORE_GOVERNANCE'].includes(decision) ||
          (canonicalTargetKey !== undefined && (typeof canonicalTargetKey !== 'string' || canonicalTargetKey.length > 128))) {
          throw workflowError('invalid_governance_decision');
        }
        const { preview } = await review.decide({ ...scope, resourceId, decision, canonicalTargetKey });
        return { preview, activePlan: active() };
      }
      case 'compile': {
        const { plan } = await plans.compile(scope);
        return { plan };
      }
      case 'verify': {
        const fingerprint = active()?.planFingerprint;
        if (!fingerprint || fingerprint !== input.planFingerprint) throw workflowError('governance_plan_changed');
        const verification = await plans.verify({ ...scope, planFingerprint: fingerprint });
        if (active()?.planFingerprint !== fingerprint) throw workflowError('governance_plan_changed');
        return { verification: { ...verification, planFingerprint: fingerprint } };
      }
      case 'dry-run': return { simulation: await plans.dryRun({ ...scope, planFingerprint: input.planFingerprint }) };
      case 'approval': {
        const plan = active();
        if (!plan || plan.planFingerprint !== input.planFingerprint || plan.status !== 'READY_FOR_EXECUTION_REVIEW') throw workflowError('governance_plan_changed');
        const simulation = await plans.dryRun({ ...scope, planFingerprint: plan.planFingerprint });
        if (simulation.status !== 'VALID' || simulation.planFingerprint !== plan.planFingerprint ||
          active()?.planFingerprint !== plan.planFingerprint) throw workflowError('governance_plan_changed');
        const context = { ...scope, planFingerprint: plan.planFingerprint };
        const deleteTargets = plan.operations.filter(op => ['DELETE_CHANNEL', 'DELETE_CATEGORY'].includes(op.type)).map(op => op.operationId + ':' + (op.resourceId || op.canonicalTargetKey));
        return { planFingerprint: plan.planFingerprint, confirmation: requiredConfirmation(context),
          deleteConfirmation: deleteTargets.length ? requiredDeleteConfirmation({ ...context, deleteTargets }) : null };
      }
      case 'receipt': {
        if (typeof input.transactionId !== 'string' || input.transactionId.length > 128) throw workflowError('invalid_governance_transaction');
        const transaction = transactions.listTransactions({ guildId }).find(row => row.guildId === guildId && row.transactionId === input.transactionId);
        if (!transaction) throw workflowError('governance_transaction_not_found');
        return { receipt: receiptSummary(transaction) };
      }
      default: throw workflowError('invalid_governance_action');
    }
  };
}

module.exports = { createGovernanceWorkflow, receiptSummary };
