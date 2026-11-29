const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { createDiscordGuildStructureMutationGateway } = require('../infrastructure/discord/discordGuildStructureMutationGateway');
const { createDiscordGovernancePlanExecutionAdapter } = require('../infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { createJsonGovernanceReviewDecisionStore } = require('../infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { createJsonGovernanceApprovedPlanStore } = require('../infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createJsonGovernanceExecutionTransactionStore } = require('../infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { createServerGovernanceApprovedPlanUseCase } = require('../application/community/serverGovernanceApprovedPlanUseCase');
const { dryRunApprovedGovernancePlan, dryRunWithExecutionPreconditions } = require('../application/community/serverGovernanceApprovedPlanDryRun');
const { createGovernanceExecutionIdentityOptions } = require('./serverGovernanceExecutionFeature');

function createServerGovernanceApprovedPlanFeature({
  resolveGuild, classifyResource, decisionStore = createJsonGovernanceReviewDecisionStore(),
  planStore = createJsonGovernanceApprovedPlanStore(), transactionStore = createJsonGovernanceExecutionTransactionStore()
} = {}) {
  const desiredState = buildFullGuildDesiredState();
  const identityOptions = createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState });
  const gateway = createDiscordGuildStructureMutationGateway(identityOptions);
  const { resolveExpectedState, assertCategoryDeletionVisibility } = createDiscordGovernancePlanExecutionAdapter(identityOptions);
  const plans = createServerGovernanceApprovedPlanUseCase({ planStore });
  async function readSnapshot(guildId) {
    const snapshot = await gateway.readExecutionSnapshot({ guildId, fresh: true });
    if (!snapshot.guildExists) throw Object.assign(new Error('Guild not found'), { code: 'GUILD_NOT_FOUND' });
    return snapshot;
  }
  function compileSnapshot({ guildId, actorId }, { inventory, rolesByKey }) {
    return plans.compile({ guildId, compiledBy: actorId, inventory, rolesByKey, desiredState, decisions: decisionStore.listDecisions({ guildId }) });
  }
  return Object.freeze({ serverGovernanceApprovedPlan: Object.freeze({
    async compile({ guildId, actorId }) {
      const snapshot = await readSnapshot(guildId);
      return transactionStore.withApprovalInputWriteLock({ guildId }, () => {
        const plan = compileSnapshot({ guildId, actorId }, snapshot);
        return plans.save({ plan, actorId });
      });
    },
    async previewPlan({ guildId, actorId }) {
      return compileSnapshot({ guildId, actorId }, await readSnapshot(guildId));
    },
    latest({ guildId }) { return plans.latest({ guildId }); },
    async dryRun({ guildId, planFingerprint }) {
      const record = plans.latest({ guildId });
      if (!record || (planFingerprint !== undefined && record.plan.planFingerprint !== planFingerprint)) {
        return dryRunApprovedGovernancePlan({ guildId });
      }
      const { inventory, rolesByKey } = await readSnapshot(guildId);
      const latest = plans.latest({ guildId });
      if (latest?.storageStatus !== 'ACTIVE' || latest.plan?.planFingerprint !== record.plan.planFingerprint) {
        return dryRunApprovedGovernancePlan({ guildId, planRecord: { ...record, storageStatus: 'SUPERSEDED' } });
      }
      const result = await dryRunWithExecutionPreconditions({
        guildId, planRecord: record, freshInventory: inventory, freshRolesByKey: rolesByKey,
        currentDesiredState: desiredState, currentDecisions: decisionStore.listDecisions({ guildId })
      }, resolveExpectedState, assertCategoryDeletionVisibility);
      const checked = plans.latest({ guildId });
      return checked?.storageStatus === 'ACTIVE' && checked.plan?.planFingerprint === record.plan.planFingerprint
        ? result : dryRunApprovedGovernancePlan({ guildId, planRecord: { ...record, storageStatus: 'SUPERSEDED' } });
    },
    async verify({ guildId, actorId = null, planFingerprint }) {
      const record = plans.latest({ guildId });
      if (!record) return Object.freeze({ status: 'BLOCKED', blockers: Object.freeze(['PLAN_NOT_FOUND']) });
      if (planFingerprint !== undefined && record.plan.planFingerprint !== planFingerprint) {
        return Object.freeze({ status: 'BLOCKED', blockers: Object.freeze(['PLAN_SUPERSEDED']) });
      }
      const { inventory, rolesByKey } = await readSnapshot(guildId);
      return plans.verify({ plan: record.plan, freshInventory: inventory, freshRolesByKey: rolesByKey, currentDesiredState: desiredState, currentDecisions: decisionStore.listDecisions({ guildId }), actorId });
    },
    audit({ guildId }) { return plans.audit({ guildId }); }
  }) });
}
module.exports = { createServerGovernanceApprovedPlanFeature };
