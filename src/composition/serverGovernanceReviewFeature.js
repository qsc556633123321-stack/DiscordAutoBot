const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { createServerGovernanceResourceIdentityPolicy } = require('../domain/community/serverGovernanceResourceIdentityPolicy');
const { buildFullGuildGovernancePreview } = require('../application/community/createServerGovernancePlanUseCase');
const { createServerGovernanceReviewDecisionUseCase } = require('../application/community/serverGovernanceReviewDecisionUseCase');
const { createDiscordGuildChannelInventoryAdapter } = require('../infrastructure/discord/discordGuildChannelInventoryAdapter');
const { createJsonGovernanceReviewDecisionStore } = require('../infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { createJsonGovernanceExecutionTransactionStore } = require('../infrastructure/storage/jsonGovernanceExecutionTransactionStore');

function createServerGovernanceReviewFeature({
  resolveGuild, classifyResource, decisionStore = createJsonGovernanceReviewDecisionStore(),
  transactionStore = createJsonGovernanceExecutionTransactionStore()
} = {}) {
  const desiredState = buildFullGuildDesiredState();
  const resourceIdentityPolicy = createServerGovernanceResourceIdentityPolicy({ desiredState });
  const inventoryPort = createDiscordGuildChannelInventoryAdapter({ resolveGuild, classifyResource, classifyInventory: resourceIdentityPolicy.classifyInventory });
  const decisions = createServerGovernanceReviewDecisionUseCase({ decisionStore, desiredState });
  function contextFromInventory(guildId, inventory) {
    const records = decisionStore.listDecisions({ guildId });
    const preview = buildFullGuildGovernancePreview({ inventory, desiredState, decisions: records });
    const review = decisions.list({ guildId, inventory, plan: preview.plan });
    return { inventory, preview: { ...preview, reviewManifest: review.manifest, resolvedPlan: review.resolvedPlan }, review };
  }
  async function context(guildId) {
    return contextFromInventory(guildId, await inventoryPort.readGuildInventory({ guildId }));
  }
  return Object.freeze({ serverGovernanceReview: Object.freeze({
    async inspect({ guildId }) { return context(guildId); },
    async decide(input) {
      const { guildId, resourceId } = input;
      const inventory = await inventoryPort.readGuildInventory({ guildId });
      await transactionStore.withApprovalInputWriteLock({ guildId }, () => {
        const current = contextFromInventory(guildId, inventory);
        const resource = inventory.find((item) => item.id === resourceId);
        if (!resource) throw new Error(`Review resource not found: ${resourceId}`);
        decisions.decide({ ...input, resource, reasonAtDecision: current.preview.reviewManifest.entries.find((item) => item.resourceId === resource.id)?.reason });
      });
      return context(guildId);
    },
    async reset({ guildId, resourceId, actorId }) {
      await transactionStore.withApprovalInputWriteLock({ guildId }, () => decisions.reset({ guildId, resourceId, actorId }));
      return context(guildId);
    },
    async bulkIgnoreUserManaged({ guildId, actorId, confirmation }) {
      const inventory = await inventoryPort.readGuildInventory({ guildId });
      await transactionStore.withApprovalInputWriteLock({ guildId }, () => {
        const current = contextFromInventory(guildId, inventory);
        decisions.bulkIgnoreUserManaged({ guildId, actorId, confirmation, entries: current.preview.reviewManifest.entries });
      });
      return context(guildId);
    },
    listAudit({ guildId }) { return decisions.listAudit({ guildId }); }
  }) });
}

module.exports = { createServerGovernanceReviewFeature };
