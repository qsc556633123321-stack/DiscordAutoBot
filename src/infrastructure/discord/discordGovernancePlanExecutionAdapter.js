const { createDiscordGuildStructureMutationGateway } = require('./discordGuildStructureMutationGateway');
const { sameOverwrites, assertNoCategoryPropagation, assertPrivateAudienceDoesNotExpand } = require('./discordGovernanceOverwriteComparison');

function createDiscordGovernancePlanExecutionAdapter(options = {}) {
  const gateway = createDiscordGuildStructureMutationGateway(options);
  async function inventory(guildId) {
    const snapshot = await gateway.readExecutionSnapshot({ guildId, fresh: true });
    if (!snapshot.guildExists) throw new Error('Governance inventory unavailable');
    return snapshot.inventory;
  }
  return Object.freeze({
    readInventory: ({ guildId }) => inventory(guildId),
    readRolesByKey: request => gateway.readRolesByKey(request),
    assertCategoryDeletionVisibility: request => gateway.assertCategoryDeletionVisibility(request),
    prepareChannelOrdering: request => gateway.prepareChannelOrdering(request),
    applyChannelOrdering: request => gateway.applyChannelOrdering(request),
    verifyChannelOrdering: request => gateway.verifyChannelOrdering(request),
    recheckBeforeMutation: true,
    async assertCompensationAccess({ guildId, before, current }) {
      assertPrivateAudienceDoesNotExpand(guildId, current.permissionSummary, before.permissionSummary);
      await gateway.assertBotAccess({ guildId, overwrites: before.permissionSummary });
    },
    async resolveExpectedState({ guildId, operation, before, projectedInventory }) {
      const readInventory = () => projectedInventory ?? inventory(guildId);
      const expected = { ...operation.expectedSnapshot };
      if (operation.type === 'MOVE_RESOURCE' && before) expected.name = before.name;
      let parent;
      if (operation.type === 'RENAME_RESOURCE' && before) {
        expected.parentId = before.parentId;
        expected.parentCanonicalKey = before.parentCanonicalKey;
        expected.permissionsSynced = before.permissionsSynced ?? Boolean(before.parentId && sameOverwrites(before.permissionSummary,
          (await readInventory()).find(item => item.id === before.parentId)?.permissionSummary));
      } else if (expected.parentCanonicalKey) {
        const parents = (await readInventory()).filter(item => item.type === 'category' && item.canonicalKey === expected.parentCanonicalKey);
        if (parents.length !== 1) throw new Error('Governance parent identity is not unique');
        parent = parents[0];
        expected.parentId = parent.id;
      } else if (Object.hasOwn(expected, 'parentCanonicalKey')) expected.parentId = null;
      if (operation.permission) expected.permissionSummary = await gateway.resolvePermissionSummary({ guildId, permission: operation.permission });
      else if (before) expected.permissionSummary = before.permissionSummary;
      if (!Array.isArray(expected.permissionSummary)) throw new Error('Governance overwrite expectation unavailable');
      if (before?.type === 'category' && operation.type === 'UPDATE_PERMISSIONS') {
        assertNoCategoryPropagation(await readInventory(), before.id, before.permissionSummary, expected.permissionSummary);
        if (!sameOverwrites(before.permissionSummary, expected.permissionSummary)) {
          throw Object.assign(new Error('Category overwrite changes require controlled manual maintenance'), { code: 'GOVERNANCE_CATEGORY_MAINTENANCE_REQUIRED' });
        }
      }
      assertPrivateAudienceDoesNotExpand(guildId, before?.permissionSummary, expected.permissionSummary);
      if (operation.permission?.inheritCategory && parent && !sameOverwrites(expected.permissionSummary, parent.permissionSummary)) {
        throw new Error('Governance category inheritance conflicts with planned overwrites');
      }
      if (operation.permission?.inheritCategory && parent) expected.permissionsSynced = true;
      await gateway.assertBotAccess({ guildId, overwrites: expected.permissionSummary });
      return expected;
    },
    async readResourceState({ guildId, resourceId }) {
      const resources = await inventory(guildId);
      const resource = resources.find(item => item.id === resourceId);
      if (!resource) return null;
      const parent = resources.find(item => item.id === resource.parentId && item.type === 'category');
      return { ...resource, permissionsSynced: Boolean(parent && sameOverwrites(resource.permissionSummary, parent.permissionSummary)) };
    },
    createCategory: ({ guildId, operation, verifiedTarget }) => gateway.createCategory({ guildId, target: { displayName: operation.expectedSnapshot?.name }, permission: operation.permission, verifiedTarget }),
    createChannel: ({ guildId, operation, parentResourceId, verifiedTarget }) => operation.expectedSnapshot?.type === 'voice' ? gateway.createVoiceChannel({ guildId, target: { displayName: operation.expectedSnapshot?.name, parentKey: operation.expectedSnapshot?.parentCanonicalKey }, parentResourceId, permission: operation.permission, verifiedTarget }) : gateway.createTextChannel({ guildId, target: { displayName: operation.expectedSnapshot?.name, parentKey: operation.expectedSnapshot?.parentCanonicalKey }, parentResourceId, permission: operation.permission, verifiedTarget }),
    moveResource: ({ guildId, resourceId, operation, parentResourceId, verifiedTarget }) => gateway.moveChannel({ guildId, resourceId, parentKey: operation.expectedSnapshot?.parentCanonicalKey, parentResourceId, permission: operation.permission, verifiedTarget }),
    renameResource: ({ guildId, resourceId, operation }) => gateway.renameChannel({ guildId, resourceId, name: operation.expectedSnapshot?.name }),
    updatePermissions: ({ guildId, resourceId, operation, verifiedTarget }) => operation.expectedSnapshot?.type === 'category' ? gateway.applyCategoryPermissions({ guildId, resourceId, permission: operation.permission, verifiedTarget }) : gateway.applyChannelPermissions({ guildId, resourceId, permission: operation.permission, verifiedTarget }),
    deleteChannel: ({ guildId, resourceId, verifiedBefore }) => gateway.deleteChannel({ guildId, resourceId, verifiedBefore }),
    deleteCategory: ({ guildId, resourceId, verifiedBefore }) => gateway.deleteCategory({ guildId, resourceId, verifiedBefore })
  });
}
module.exports = { createDiscordGovernancePlanExecutionAdapter };
