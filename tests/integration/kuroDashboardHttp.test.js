const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { createDashboardApp } = require('../../apps/api/server');
const { createDashboardSessionStore } = require('../../apps/api/dashboardSessionStore');
const { createGovernanceWorkflow } = require('../../apps/api/governance-workflow');

test('OAuth callback is single use; durable session authorizes only managed guilds and logout revokes it', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-session-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let exchanges = 0;
  let governanceCalls = 0;
  let writesEnabled = false;
  let administrator = false;
  let simulationValid = false;
  const guildId = '123456789012345678', actorId = '123456789012345679';
  const saved = { status: 'READY_FOR_EXECUTION_REVIEW', planFingerprint: 'saved-plan', operations: [{ type: 'DELETE_CHANNEL', operationId: 'delete', resourceId: 'resource' }] };
  const governanceWorkflow = createGovernanceWorkflow({
    resolveGuild: async id => ({ id, ownerId: 'different-owner', members: { fetch: async () => ({ id: actorId, permissions: { has: () => administrator } }) } }),
    createPlans: () => ({ serverGovernanceApprovedPlan: {
      latest: () => ({ plan: saved }),
      dryRun: async scope => {
        assert.equal(scope.planFingerprint, saved.planFingerprint);
        return { status: simulationValid ? 'VALID' : 'BLOCKED', planFingerprint: saved.planFingerprint, writes: 0 };
      }
    } }),
    createReview: () => ({ serverGovernanceReview: {} }),
    transactions: { listTransactions: () => [
      { guildId, transactionId: 'tx-1', status: 'PARTIAL_ROLLBACK', ownerToken: 'secret-token', pendingWrite: { operationId: 'op-1' }, receipt: { rollbackResults: [{ operationId: 'op-1', state: 'ROLLBACK_FAILED', failure: { code: 'DRIFT', detail: 'secret-detail' } }] } },
      { guildId, transactionId: 'tx-recovered', status: 'INTERRUPTED_REQUIRES_REVIEW', pendingWrite: { operationId: 'unconfirmed' }, irreversibleOperationsCompleted: ['verified-delete'] },
      { guildId: '123456789012345680', transactionId: 'foreign', status: 'SUCCEEDED' }
    ] }
  });
  const upstream = async url => {
    if (url.endsWith('/oauth2/token')) { exchanges++; return Response.json({ access_token: 'local-only-access', expires_in: 3600 }); }
    assert.ok(url.endsWith('/users/@me'));
    return Response.json({ id: actorId });
  };
  const start = async () => {
    const app = createDashboardApp({ db: createDashboardSessionStore(directory, 'x'.repeat(32)), discord: {
      getManageableGuilds: async () => [{ id: 'one' }, { id: guildId }], getGuildRoles: async id => { assert.equal(id, 'one'); return []; }
    }, canExecuteGovernanceWrites: () => writesEnabled, governanceWorkflow, governanceExecution: { async execute(input) {
      governanceCalls++;
      assert.equal(input.guildId, guildId);
      assert.equal(input.actorId, actorId);
      assert.match(input.confirmation, /^EXECUTE_/);
      assert.match(input.deleteConfirmation, /^DELETE_/);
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
  const workflow = '/api/guilds/' + guildId + '/governance-workflow';
  const workflowRequest = input => restarted(workflow, { ...write(trusted), body: JSON.stringify(input) });
  assert.equal((await workflowRequest({ action: 'receipt', transactionId: 'tx-1' })).status, 403);
  administrator = true;
  assert.equal((await workflowRequest({ action: 'compile' })).status, 403);
  assert.equal((await workflowRequest({ action: 'receipt', transactionId: 'foreign' })).status, 404);
  const receipt = await (await workflowRequest({ action: 'receipt', transactionId: 'tx-1' })).json();
  assert.equal(receipt.receipt.pendingOperationId, 'op-1');
  assert.equal(receipt.receipt.rollbackResults[0].failure, 'DRIFT');
  assert.doesNotMatch(JSON.stringify(receipt), /secret-/);
  const { receipt: recovered } = await (await workflowRequest({ action: 'receipt', transactionId: 'tx-recovered' })).json();
  assert.equal(recovered.pendingOperationId, 'unconfirmed');
  assert.deepEqual(recovered.irreversibleOperationsCompleted, ['verified-delete']);
  const readOnly = await restarted(endpoint, write(trusted));
  assert.equal(readOnly.status, 403);
  assert.equal((await readOnly.json()).error, 'dashboard_read_only');
  assert.equal(governanceCalls, 0);
  writesEnabled = true;
  assert.equal((await workflowRequest({ action: 'approval', planFingerprint: 'stale-plan' })).status, 409);
  assert.equal((await workflowRequest({ action: 'approval', planFingerprint: saved.planFingerprint })).status, 409);
  simulationValid = true;
  const approval = await (await workflowRequest({ action: 'approval', planFingerprint: saved.planFingerprint })).json();
  assert.match(approval.confirmation, /^EXECUTE_/);
  assert.match(approval.deleteConfirmation, /^DELETE_/);
  assert.match(approval.approvalProof, /^\d{13}\.[a-f0-9]{64}$/);
  assert.equal((await restarted('/api/guilds/123456789012345680/governance-execution', write(trusted))).status, 403);
  assert.equal((await (await restarted(endpoint, write(trusted))).json()).error, 'governance_approval_required');
  const approvedWrite = { ...write(trusted), body: JSON.stringify(approval) };
  assert.equal((await (await restarted(endpoint, { ...approvedWrite, body: JSON.stringify({ ...approval, deleteConfirmation: 'other' }) })).json()).error, 'governance_approval_required');
  const denied = await restarted(endpoint, approvedWrite);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { ok: false, status: 'ABORTED', code: 'FEATURE_DISABLED' });
  assert.equal(governanceCalls, 1);
  assert.equal((await restarted('/auth/logout', { ...authenticated, method: 'POST' })).status, 200);
  assert.equal((await request('/api/me', authenticated)).status, 401);
});
