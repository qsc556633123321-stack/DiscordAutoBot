const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { createDashboardApp } = require('../../apps/api/server');
const { createDashboardSessionStore } = require('../../apps/api/dashboardSessionStore');

test('OAuth callback is single use; durable session authorizes only managed guilds and logout revokes it', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-session-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let exchanges = 0;
  let governanceCalls = 0;
  let writesEnabled = false;
  const guildId = '123456789012345678', actorId = '123456789012345679';
  const upstream = async url => {
    if (url.endsWith('/oauth2/token')) { exchanges++; return Response.json({ access_token: 'local-only-access', expires_in: 3600 }); }
    assert.ok(url.endsWith('/users/@me'));
    return Response.json({ id: actorId });
  };
  const start = async () => {
    const app = createDashboardApp({ db: createDashboardSessionStore(directory, 'x'.repeat(32)), discord: {
      getManageableGuilds: async () => [{ id: 'one' }, { id: guildId }], getGuildRoles: async id => { assert.equal(id, 'one'); return []; }
    }, canExecuteGovernanceWrites: () => writesEnabled, governanceExecution: { async execute(input) {
      governanceCalls++;
      assert.deepEqual(input, { guildId, actorId, confirmation: 'test', deleteConfirmation: 'separate-test' });
      return { status: 'ABORTED', finalVerification: { code: 'FEATURE_DISABLED', detail: 'not-public' } };
    } }, previewCommunityLayout: () => assert.fail(), fetch: upstream });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return (route, options) => fetch('http://127.0.0.1:' + server.address().port + route, { redirect: 'manual', ...options });
  };
  const request = await start();
  const login = await request('/auth/discord');
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  const headers = { cookie: login.headers.getSetCookie()[0].split(';')[0] };
  const callback = '/auth/discord/callback?code=test&state=' + state;
  assert.equal((await request(callback + 'bad', { headers })).status, 400);
  const result = await request(callback, { headers });
  assert.equal(result.status, 302);
  assert.equal((await request(callback, { headers })).status, 400);
  assert.equal(exchanges, 1);
  const authenticated = { headers: { cookie: result.headers.getSetCookie().find(c => c.startsWith('dcos_session=')).split(';')[0] } };
  const restarted = await start();
  assert.equal((await restarted('/api/guilds/one/roles', authenticated)).status, 200);
  assert.equal((await restarted('/api/guilds/two/roles', authenticated)).status, 403);
  const endpoint = '/api/guilds/' + guildId + '/governance-execution';
  const payload = JSON.stringify({ actorId: 'untrusted-client', confirmation: 'test', deleteConfirmation: 'separate-test' });
  const write = origin => ({ method: 'POST', body: payload, headers: { ...authenticated.headers, 'content-type': 'application/json', ...(origin ? { origin } : {}) } });
  assert.equal((await restarted(endpoint, write())).status, 403);
  assert.equal((await restarted(endpoint, write('https://untrusted.example'))).status, 403);
  const trusted = new URL(process.env.DASHBOARD_WEB_URL || 'http://localhost:3000').origin;
  const readOnly = await restarted(endpoint, write(trusted));
  assert.equal(readOnly.status, 403);
  assert.equal((await readOnly.json()).error, 'dashboard_read_only');
  assert.equal(governanceCalls, 0);
  writesEnabled = true;
  assert.equal((await restarted('/api/guilds/123456789012345680/governance-execution', write(trusted))).status, 403);
  const denied = await restarted(endpoint, write(trusted));
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { ok: false, status: 'ABORTED', code: 'FEATURE_DISABLED' });
  assert.equal(governanceCalls, 1);
  assert.equal((await restarted('/auth/logout', { ...authenticated, method: 'POST' })).status, 200);
  assert.equal((await request('/api/me', authenticated)).status, 401);
});
