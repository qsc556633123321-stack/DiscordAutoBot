const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRestGovernanceGuildResolver, createDashboardGovernanceExecution } = require('../../apps/api/governance-execution');
const { createGovernanceRestRequest } = require('../../src/infrastructure/discord/discordGovernanceRestGuildResolver');
const { REST, RateLimitError } = require('discord.js');

test('Discord command transport uses one SDK attempt on a 5xx response', async () => {
  let attempts = 0;
  const request = createGovernanceRestRequest({ getToken: () => 'local-only', createRest: options => new REST({ ...options,
    makeRequest: async (_url, { method }) => {
      assert.equal(method, 'DELETE');
      attempts++;
      return new Response(null, { status: 502, statusText: 'Bad Gateway' });
    }
  }) });
  await assert.rejects(() => request('/channels/123456789012345680', { method: 'DELETE' }), { status: 502 });
  assert.equal(attempts, 1);
});

test('Discord command transport refuses to queue or resend a rate-limited deletion', async () => {
  let attempts = 0;
  const request = createGovernanceRestRequest({ getToken: () => 'local-only', createRest: options => new REST({ ...options,
    makeRequest: async () => {
      attempts++;
      return new Response(null, { status: 429, headers: { 'retry-after': '0.001', 'x-ratelimit-scope': 'shared' } });
    }
  }) });
  const remove = () => request('/channels/123456789012345680', { method: 'DELETE' });
  await assert.rejects(remove, RateLimitError);
  assert.equal(attempts, 1);
});

test('REST governance facade uses a single scoped create and binds authenticated guild members', async () => {
  const guildId = '123456789012345678', actorId = '123456789012345679', resourceId = '123456789012345680';
  const writes = [], base = '/guilds/' + guildId;
  const row = { id: resourceId, name: 'private', type: 0, position: 0, permission_overwrites: [] };
  const resolve = createRestGovernanceGuildResolver(async (path, options) => {
    if (options) { writes.push({ path, ...options }); return { ...row, permission_overwrites: options.body.permission_overwrites }; }
    if (path === base) return { id: guildId, owner_id: actorId };
    if (path === base + '/channels') return [row];
    if (path === base + '/roles') return [{ id: guildId, permissions: '0' }];
    if (path === base + '/members/' + actorId) return { user: { id: actorId }, roles: [] };
    assert.fail(path);
  });
  const guild = await resolve(guildId);
  assert.equal((await guild.members.fetch({ user: actorId })).id, actorId);
  const permissionOverwrites = [{ id: guildId, type: 0, allow: '0', deny: '1024' }];
  assert.equal((await guild.channels.create({ name: 'private', type: 0, parent: null, permissionOverwrites })).id, resourceId);
  assert.deepEqual(writes, [{ path: base + '/channels', method: 'POST', body: { name: 'private', type: 0, parent_id: null, permission_overwrites: permissionOverwrites } }]);
  await assert.rejects(resolve('invalid'), /Invalid guild identity/);
});

test('real Dashboard composition defaults to denying governance execution before transport', async () => {
  const service = createDashboardGovernanceExecution({
    configuration: { governanceEnabled: true, executionEnabled: false },
    request: async () => assert.fail('Disabled path may not call REST')
  });
  const receipt = await service.execute({ guildId: '123456789012345678', actorId: '123456789012345679', confirmation: 'fixture' });
  assert.equal(receipt.finalVerification.code, 'FEATURE_DISABLED');
});
