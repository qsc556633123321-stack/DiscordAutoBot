const assert = require('node:assert/strict');
const { createDiscordGuildChannelInventoryAdapter } = require('../../../src/infrastructure/discord/discordGuildChannelInventoryAdapter');
void (async () => {
  const adapter = createDiscordGuildChannelInventoryAdapter({
    resolveGuild: async () => ({ systemChannelId: '1', channels: { cache: new Map([['1', { id: '1', name: 'general', type: 0, parentId: null, position: 2, rawPosition: 5, managed: false, permissionOverwrites: { cache: new Map() } }]]) } }),
    classifyResource: () => ({ canonicalKey: 'channel:general', purpose: 'general_chat', owner: 'MANAGED_CANONICAL', lifecycle: 'persistent' })
  });
  const inventory = await adapter.readGuildInventory({ guildId: 'g1' });
  assert.deepEqual(Object.keys(inventory[0]), ['id', 'name', 'type', 'parentId', 'parentCanonicalKey', 'position', 'orderingType', 'orderProtected', 'permissionSummary', 'managed', 'runtime', 'canonicalKey', 'purpose', 'owner', 'lifecycle', 'accessProfile', 'accessRoleKey', 'replacementKey', 'migrationReviewReason']);
  assert.equal(inventory[0].position, 5);
  assert.equal(inventory[0].orderingType, 'text');
  assert.equal(inventory[0].orderProtected, true);
  assert.equal(inventory[0].owner, 'SYSTEM_PROTECTED');
  assert.equal(inventory[0].type, 'text');
  console.log('Discord guild channel inventory adapter tests passed.');
})();
