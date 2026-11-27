const assert = require('node:assert/strict');

process.env.DISCORD_TOKEN = 'test-token';
const requests = [];
const responses = new Map([
  ['/users/@me/guilds', [{ id: 'guild-1', name: 'Guild', icon: null, owner: true, permissions: String((1n << 5n)) }]],
  ['/guilds/guild-1', { id: 'guild-1', name: 'Guild' }],
  ['/guilds/guild-1/channels', [
    { id: 'cat', name: 'Category', type: 4, position: 0, permission_overwrites: [] },
    { id: 'text', name: 'chat', type: 0, parent_id: 'cat', position: 1, permission_overwrites: [] }
  ]],
  ['/guilds/guild-1/roles', [{ id: 'guild-1', name: '@everyone', position: 0 }, { id: 'role', name: 'Member', position: 1, color: 0, managed: false }]],
  ['/users/@me', { id: 'bot', username: 'Kuro', discriminator: '0' }],
  ['/channels/text/messages/existing', { id: 'existing', author: { id: 'someone-else' } }]
]);

global.fetch = async (url, options = {}) => {
  const pathname = new URL(url).pathname.replace('/api/v10', '');
  requests.push({ pathname, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null, authorization: options.headers.Authorization });
  const data = responses.get(pathname);
  if (data === undefined && pathname === '/channels/text/messages') return { ok: true, status: 200, json: async () => ({ id: 'sent' }) };
  if (data === undefined) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => structuredClone(data) };
};

const dashboardDiscord = require('../../apps/api/discord');

void (async () => {
  const guilds = await dashboardDiscord.getManageableGuilds('oauth-token');
  assert.equal(guilds[0].botPresent, true);
  assert.equal(requests[0].authorization, 'Bearer oauth-token');
  const channels = await dashboardDiscord.getGuildChannels('guild-1');
  assert.equal(channels.categories[0].channels[0].id, 'text');
  await dashboardDiscord.publishPanel('guild-1', 'text', { messageId: 'existing', title: 'Panel' });
  assert.equal(requests.filter((request) => request.pathname === '/channels/text/messages' && request.method === 'POST').length, 1);
  assert.equal(requests.some((request) => request.method === 'PATCH'), false);
  assert.equal(requests.filter((request) => request.authorization === 'Bot test-token').length > 0, true);
  console.log('Kuro Dashboard Discord REST integration tests passed.');
})();
