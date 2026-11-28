const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { createExecuteApprovedGovernancePlanUseCase } = require('../application/community/executeApprovedGovernancePlanUseCase');
const { createJsonGovernanceExecutionTransactionStore } = require('../infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { createDiscordGovernancePlanExecutionAdapter } = require('../infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { createJsonGovernanceApprovedPlanStore } = require('../infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createJsonGovernanceReviewDecisionStore } = require('../infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { getServerGovernanceConfiguration } = require('../core/serverGovernanceConfiguration');
const { createGovernanceExecutionIdentityOptions } = require('./serverGovernanceExecutionFeature');

function createServerGovernanceExecutionSafetyFeature({ resolveGuild, classifyResource, transactionStore = createJsonGovernanceExecutionTransactionStore(), planStore = createJsonGovernanceApprovedPlanStore(), decisionStore = createJsonGovernanceReviewDecisionStore(), mutationGateway, configuration = getServerGovernanceConfiguration() } = {}) {
  const desiredState = buildFullGuildDesiredState();
  const gateway = mutationGateway ?? createDiscordGovernancePlanExecutionAdapter(createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState }));
  const executionEnabled = configuration.governanceEnabled !== false && configuration.executionEnabled === true;
  const executeApprovedPlan = createExecuteApprovedGovernancePlanUseCase({ transactionStore, mutationGateway: gateway, executionEnabled });
  return Object.freeze({ serverGovernanceExecutionSafety: Object.freeze({
    async execute({ guildId, actorId, confirmation, deleteConfirmation }) {
      const request = { guildId, actorId, confirmation, deleteConfirmation, freshDesiredState: desiredState };
      if (!executionEnabled) return executeApprovedPlan.execute(request);
      const authorize = async () => {
        try {
          const guild = await resolveGuild?.(guildId);
          if (!guild || guild.id !== guildId || !actorId) throw new Error('Guild or actor unavailable');
          const member = await guild.members.fetch({ user: actorId, force: true, cache: false });
          if (member.id === actorId && (guild.ownerId === actorId || member.permissions?.has('Administrator'))) return;
        } catch {
          // Unavailable or unverified live authority is denied rather than cached.
        }
        throw Object.assign(new Error('Governance administrator authorization required'), { code: 'GOVERNANCE_AUTHORIZATION_REQUIRED' });
      };
      await authorize();
      return executeApprovedPlan.execute({
        ...request,
        planRecord: planStore.loadLatestPlan({ guildId }),
        readApprovalContext: async () => {
          await authorize();
          return { planRecord: planStore.loadLatestPlan({ guildId }), decisions: decisionStore.listDecisions({ guildId }) };
        }
      });
    },
    recoverInterrupted({ guildId }) { return executeApprovedPlan.recoverInterrupted({ guildId }); }
  }) });
}
module.exports = { createServerGovernanceExecutionSafetyFeature };
