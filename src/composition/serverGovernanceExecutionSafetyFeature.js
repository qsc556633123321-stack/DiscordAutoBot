const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { createExecuteApprovedGovernancePlanUseCase } = require('../application/community/executeApprovedGovernancePlanUseCase');
const { dryRunWithExecutionPreconditions } = require('../application/community/serverGovernanceApprovedPlanDryRun');
const { createJsonGovernanceExecutionTransactionStore } = require('../infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { createDiscordGovernancePlanExecutionAdapter } = require('../infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { createGovernanceRestRequest, createRestGovernanceGuildResolver } = require('../infrastructure/discord/discordGovernanceRestGuildResolver');
const { createJsonGovernanceApprovedPlanStore } = require('../infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createJsonGovernanceReviewDecisionStore } = require('../infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { getServerGovernanceConfiguration } = require('../core/serverGovernanceConfiguration');
const { createGovernanceExecutionIdentityOptions } = require('./serverGovernanceExecutionFeature');

async function assertGovernanceAdministrator(resolveGuild, { guildId, actorId }) {
  try {
    const guild = await resolveGuild?.(guildId);
    if (!guild || guild.id !== guildId || !actorId) throw new Error('Guild or actor unavailable');
    const member = await guild.members.fetch({ user: actorId, force: true, cache: false });
    if (member.id === actorId && (guild.ownerId === actorId || member.permissions?.has('Administrator'))) return;
  } catch {
    // Unavailable or unverified live authority is denied rather than cached.
  }
  throw Object.assign(new Error('Governance administrator authorization required'), { code: 'GOVERNANCE_AUTHORIZATION_REQUIRED' });
}

function createServerGovernanceExecutionSafetyFeature({ resolveGuild, classifyResource, transactionStore = createJsonGovernanceExecutionTransactionStore(), planStore = createJsonGovernanceApprovedPlanStore(), decisionStore = createJsonGovernanceReviewDecisionStore(), mutationGateway, configuration = getServerGovernanceConfiguration() } = {}) {
  const desiredState = buildFullGuildDesiredState();
  const gateway = mutationGateway ?? createDiscordGovernancePlanExecutionAdapter(createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState }));
  const executionEnabled = configuration.governanceEnabled !== false && configuration.executionEnabled === true;
  const executeApprovedPlan = createExecuteApprovedGovernancePlanUseCase({ transactionStore, mutationGateway: gateway, executionEnabled });
  return Object.freeze({ serverGovernanceExecutionSafety: Object.freeze({
    async execute({ guildId, actorId, confirmation, deleteConfirmation, planFingerprint }) {
      const request = { guildId, actorId, confirmation, deleteConfirmation, freshDesiredState: desiredState };
      if (!executionEnabled) return executeApprovedPlan.execute(request);
      const authorize = () => assertGovernanceAdministrator(resolveGuild, request);
      await authorize();
      return executeApprovedPlan.execute({
        ...request,
        planRecord: planStore.loadLatestPlan({ guildId }),
        validateApprovedPlan: (input) => planFingerprint === undefined || input.planRecord.plan.planFingerprint === planFingerprint
          ? dryRunWithExecutionPreconditions(input, gateway.resolveExpectedState, gateway.assertCategoryDeletionVisibility) : { status: 'BLOCKED', blockers: ['PLAN_STALE'] },
        readApprovalContext: async () => {
          await authorize();
          return { planRecord: planStore.loadLatestPlan({ guildId }), decisions: decisionStore.listDecisions({ guildId }) };
        }
      });
    },
    recoverInterrupted({ guildId }) { return executeApprovedPlan.recoverInterrupted({ guildId }); }
  }) });
}
const requestByClient = new WeakMap();

function createDiscordCommandGovernanceExecutionFeature(client) {
  if (!requestByClient.has(client)) requestByClient.set(client, createGovernanceRestRequest({ getToken: () => client.token }));
  return createServerGovernanceExecutionSafetyFeature({ resolveGuild: createRestGovernanceGuildResolver(requestByClient.get(client)) });
}

module.exports = { assertGovernanceAdministrator, createDiscordCommandGovernanceExecutionFeature, createServerGovernanceExecutionSafetyFeature };
