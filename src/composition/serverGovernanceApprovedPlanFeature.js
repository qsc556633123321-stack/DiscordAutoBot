const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { createDiscordGuildStructureMutationGateway } = require('../infrastructure/discord/discordGuildStructureMutationGateway');
const { createJsonGovernanceReviewDecisionStore } = require('../infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { createJsonGovernanceApprovedPlanStore } = require('../infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createServerGovernanceApprovedPlanUseCase } = require('../application/community/serverGovernanceApprovedPlanUseCase');
const { createGovernanceExecutionIdentityOptions } = require('./serverGovernanceExecutionFeature');

function createServerGovernanceApprovedPlanFeature({ resolveGuild, classifyResource, decisionStore = createJsonGovernanceReviewDecisionStore(), planStore = createJsonGovernanceApprovedPlanStore() } = {}) {
  const desiredState = buildFullGuildDesiredState();
  const gateway = createDiscordGuildStructureMutationGateway(createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState }));
  const plans = createServerGovernanceApprovedPlanUseCase({ planStore });
  async function readSnapshot(guildId) {
    const snapshot = await gateway.readExecutionSnapshot({ guildId, fresh: true });
    if (!snapshot.guildExists) throw Object.assign(new Error('Guild not found'), { code: 'GUILD_NOT_FOUND' });
    return snapshot;
  }
  return Object.freeze({ serverGovernanceApprovedPlan: Object.freeze({
    async compile({ guildId, actorId }) {
      const { inventory, rolesByKey } = await readSnapshot(guildId);
      const decisions = decisionStore.listDecisions({ guildId });
      const plan = plans.compile({ guildId, compiledBy: actorId, inventory, rolesByKey, desiredState, decisions });
      return plans.save({ plan, actorId });
    },
    latest({ guildId }) { return plans.latest({ guildId }); },
    async verify({ guildId, actorId = null }) {
      const record = plans.latest({ guildId });
      if (!record) return Object.freeze({ status: 'BLOCKED', blockers: Object.freeze(['PLAN_NOT_FOUND']) });
      const { inventory, rolesByKey } = await readSnapshot(guildId);
      return plans.verify({ plan: record.plan, freshInventory: inventory, freshRolesByKey: rolesByKey, currentDesiredState: desiredState, currentDecisions: decisionStore.listDecisions({ guildId }), actorId });
    },
    audit({ guildId }) { return plans.audit({ guildId }); }
  }) });
}
module.exports = { createServerGovernanceApprovedPlanFeature };
