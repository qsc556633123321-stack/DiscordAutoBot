const assert = require('node:assert/strict');
const { test } = require('node:test');
const { InteractionContextType, MessageFlags, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { createServerGovernanceExecuteCommand } = require('../../../src/presentation/commands/serverGovernanceExecuteCommand');
const { createServerGovernanceExecutionSafetyFeature } = require('../../../src/composition/serverGovernanceExecutionSafetyFeature');
const { getServerGovernanceConfiguration } = require('../../../src/core/serverGovernanceConfiguration');

function fixture({
  guildId = 'guild', ownerId = 'owner', permissions = PermissionFlagsBits.Administrator,
  fetchError, memberId = 'actor', fetchedGuildId = guildId, deleteConfirmation = '  DELETE_exact  '
} = {}) {
  const events = [];
  const guild = {
    id: fetchedGuildId, ownerId,
    members: { async fetch(options) {
      events.push(['member', options]);
      if (fetchError === 'member') throw new Error('private member error');
      return { id: memberId, permissions: new PermissionsBitField(permissions) };
    } }
  };
  const interaction = {
    guildId, user: { id: 'actor' },
    guild: { id: guildId, ownerId: 'actor' },
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    client: { guilds: { async fetch(options) {
      events.push(['guild', options]);
      if (fetchError === 'guild') throw new Error('private guild error');
      return guild;
    } } },
    options: { getString(name, required) {
      if (name === 'confirmation') {
        assert.equal(required, true);
        return '  EXECUTE_exact  ';
      }
      assert.equal(name, 'delete-confirmation');
      return deleteConfirmation;
    } },
    async deferReply(options) { events.push(['defer', options]); },
    async editReply(content) { events.push(['reply', content]); }
  };
  return { interaction, guild, events };
}

test('declares a guild-only admin command with separate confirmation options', () => {
  const data = createServerGovernanceExecuteCommand().data.toJSON();
  assert.equal(data.name, 'server-governance-execute');
  assert.equal(data.default_member_permissions, String(PermissionFlagsBits.Administrator));
  assert.deepEqual(data.contexts, [InteractionContextType.Guild]);
  assert.deepEqual(data.options.map(({ name, required }) => [name, required]), [
    ['confirmation', true], ['delete-confirmation', false]
  ]);
});

test('checks fresh admin authority, then delegates once with both exact confirmations', async () => {
  const { interaction, guild, events } = fixture();
  interaction.memberPermissions = new PermissionsBitField();
  interaction.guild.ownerId = 'owner';
  const command = createServerGovernanceExecuteCommand({
    createFeature: ({ resolveGuild, ...overrides }) => {
      assert.deepEqual(overrides, {});
      events.push(['feature']);
      return { serverGovernanceExecutionSafety: { async execute(input) {
        events.push(['execute', input]);
        assert.equal(await resolveGuild('guild'), guild);
        assert.equal(await resolveGuild('other'), null);
        return { status: 'SUCCEEDED' };
      } } };
    }
  });
  await command.execute(interaction);
  assert.deepEqual(events, [
    ['defer', { flags: MessageFlags.Ephemeral }],
    ['guild', { guild: 'guild', force: true }],
    ['member', { user: 'actor', force: true, cache: false }],
    ['feature'],
    ['execute', { guildId: 'guild', actorId: 'actor', confirmation: '  EXECUTE_exact  ', deleteConfirmation: '  DELETE_exact  ' }],
    ['guild', { guild: 'guild', force: true }],
    ['reply', 'Governance execution: SUCCEEDED.']
  ]);
});

test('accepts the fresh guild owner without admin bits and leaves deletion checks to the service', async () => {
  const { interaction, events } = fixture({ ownerId: 'actor', permissions: 0n, deleteConfirmation: null });
  interaction.guild.ownerId = 'old-owner';
  const calls = [];
  const command = createServerGovernanceExecuteCommand({ createFeature: () => ({
    serverGovernanceExecutionSafety: { async execute(input) {
      calls.push(input);
      return { status: 'ABORTED', finalVerification: { code: 'DELETE_CONFIRMATION_MISMATCH', detail: 'private' } };
    } }
  }) });
  await command.execute(interaction);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].deleteConfirmation, null);
  assert.deepEqual(events.at(-1), ['reply', 'Governance execution: ABORTED (DELETE_CONFIRMATION_MISMATCH).']);
});

test('fails closed without invoking the feature when fresh authority is absent or unavailable', async () => {
  const cases = [
    [{ guildId: null }, ['defer', 'reply'], /only be used in a server/],
    [{ permissions: PermissionFlagsBits.ManageGuild }, ['defer', 'guild', 'member', 'reply'], /owner or an Administrator/],
    [{ fetchError: 'guild' }, ['defer', 'guild', 'reply'], /Could not verify/],
    [{ fetchError: 'member' }, ['defer', 'guild', 'member', 'reply'], /Could not verify/],
    [{ fetchedGuildId: 'other' }, ['defer', 'guild', 'reply'], /Could not verify/],
    [{ memberId: 'other' }, ['defer', 'guild', 'member', 'reply'], /Could not verify/]
  ];
  let featureCalls = 0;
  const command = createServerGovernanceExecuteCommand({ createFeature: () => { featureCalls++; } });
  for (const [options, sequence, reply] of cases) {
    const { interaction, events } = fixture(options);
    await command.execute(interaction);
    assert.deepEqual(events.map(([event]) => event), sequence);
    assert.deepEqual(events[0][1], { flags: MessageFlags.Ephemeral });
    assert.match(events.at(-1)[1], reply);
    assert.doesNotMatch(events.at(-1)[1], /private/);
  }
  assert.equal(featureCalls, 0);
});

test('uses the real shared service default-off response without touching the gateway or transactions', async () => {
  const { interaction, events } = fixture();
  const command = createServerGovernanceExecuteCommand({
    createFeature: (options) => createServerGovernanceExecutionSafetyFeature({
      ...options,
      configuration: getServerGovernanceConfiguration({}),
      planStore: { loadLatestPlan: () => null },
      decisionStore: { listDecisions: () => [] }
    })
  });
  await command.execute(interaction);
  assert.deepEqual(events.map(([event]) => event), ['defer', 'guild', 'member', 'reply']);
  assert.deepEqual(events.at(-1), ['reply', 'Governance execution: ABORTED (FEATURE_DISABLED).']);
});

test('reports an unknown outcome without retrying or exposing an execution error', async () => {
  const { interaction, events } = fixture();
  let calls = 0;
  const command = createServerGovernanceExecuteCommand({ createFeature: () => ({
    serverGovernanceExecutionSafety: { async execute() {
      calls++;
      throw new Error('private execution error');
    } }
  }) });
  await command.execute(interaction);
  assert.equal(calls, 1);
  assert.deepEqual(events.at(-1), ['reply', 'Could not confirm the governance execution outcome. Review its status before retrying.']);
});
