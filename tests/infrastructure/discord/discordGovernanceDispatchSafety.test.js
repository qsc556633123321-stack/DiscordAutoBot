const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { createDiscordGuildStructureMutationGateway } = require('../../../src/infrastructure/discord/discordGuildStructureMutationGateway');
const { createDiscordGovernancePlanExecutionAdapter } = require('../../../src/infrastructure/discord/discordGovernancePlanExecutionAdapter');

const guildId = 'guild';
const channel = (id, type, name, parentId = null) => ({ id, type, name, parentId,
  permissionOverwrites: { cache: new Map() }, delete: () => assert.fail('unexpected deletion') });

function fixture() {
  const category = channel('category', ChannelType.GuildCategory, 'private');
  const rows = new Map([[category.id, category]]);
  let permissions = PermissionFlagsBits.ManageChannels;
  const guild = { id: guildId, ownerId: 'owner', channels: { fetch: async () => rows, create: () => assert.fail('unexpected creation') },
    members: { fetchMe: async () => ({ id: 'bot', roles: { cache: new Map() } }) },
    roles: { fetch: async () => new Map([[guildId, { id: guildId, permissions: { bitfield: permissions } }]]) } };
  const options = { resolveGuild: async () => guild, classifyResource: row => ({ canonicalKey: row.id }) };
  const gateway = createDiscordGuildStructureMutationGateway(options);
  const adapter = createDiscordGovernancePlanExecutionAdapter(options);
  return { gateway, adapter, guild, rows, admin: () => { permissions = PermissionFlagsBits.Administrator; } };
}

test('category deletion requires complete visibility and a fresh empty child list', async () => {
  const f = fixture();
  const remove = () => f.gateway.deleteCategory({ guildId, resourceId: 'category' });
  await assert.rejects(remove, /prove visibility/);
  f.admin();
  f.rows.set('late-child', channel('late-child', ChannelType.GuildText, 'late', 'category'));
  await assert.rejects(remove, /proven empty/);
  let deletions = 0;
  f.rows.delete('late-child');
  f.rows.get('category').delete = () => { deletions++; };
  await remove();
  assert.equal(deletions, 1);
});

test('the last fetch checks the exact approved deletion state, not only ID and type', async () => {
  const f = fixture();
  f.admin();
  f.rows.set('text', channel('text', ChannelType.GuildText, 'approved'));
  for (const [resourceId, method] of [['text', 'deleteChannel'], ['category', 'deleteCategory']]) {
    const verifiedBefore = await f.adapter.readResourceState({ guildId, resourceId });
    f.rows.get(resourceId).name = 'edited after precheck';
    await assert.rejects(() => f.adapter[method]({ guildId, resourceId, verifiedBefore }), /changed immediately before dispatch/);
  }
});

test('dispatch refuses a newly protected delete or a newly appeared create target', async () => {
  const f = fixture();
  f.rows.set('late', channel('late', ChannelType.GuildText, 'late', 'category'));
  f.guild.systemChannelId = 'late';
  await assert.rejects(() => f.gateway.deleteChannel({ guildId, resourceId: 'late' }), { writeNotApplied: true });
  await assert.rejects(() => f.gateway.createTextChannel({ guildId, target: { displayName: 'late' }, verifiedTarget: {
    canonicalKey: 'late', type: 'text', parentId: 'category', parentCanonicalKey: 'category', permissionsSynced: true, permissionSummary: []
  } }), { writeNotApplied: true });
});
