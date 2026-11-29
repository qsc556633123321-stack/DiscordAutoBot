import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executionBody, executeGovernance, runGovernanceAction } from '../../apps/web/lib/governanceWorkflow.mjs';

const guildId = '123456789012345678';
const planFingerprint = 'saved-plan';
const plan = { status: 'READY_FOR_EXECUTION_REVIEW', guildId, planFingerprint, blockedReasons: [],
  operations: [{ operationId: 'delete', type: 'DELETE_CHANNEL', resourceId: guildId }] };
const verification = { status: 'VALID', planFingerprint, blockers: [] };
const approval = { planFingerprint, approvalProof: 'signed-proof', confirmation: 'EXECUTE_one', deleteConfirmation: 'DELETE_two' };

test('workflow binds verification requests and rejects mismatched responses', async () => {
  const api = async (route, options) => {
    assert.equal(route, `/api/guilds/${guildId}/governance-workflow`);
    assert.deepEqual(JSON.parse(options.body), { action: 'verify', planFingerprint });
    return { ok: true, guildId, verification };
  };
  assert.deepEqual((await runGovernanceAction(api, guildId, 'verify', { planFingerprint })).verification, verification);
  assert.equal((await runGovernanceAction(async () => ({ ok: true, guildId, verification: { ...verification, planFingerprint: 'other' } }),
    guildId, 'verify', { planFingerprint })).error, 'invalid_response');
  assert.equal((await runGovernanceAction(() => assert.fail('must not send an unbound request'), guildId, 'dry-run')).ok, false);
});

test('execution requires two distinct confirmations for deletes and preserves a failed receipt pointer', async () => {
  assert.equal(executionBody(plan, verification, approval, approval.confirmation, ''), null);
  assert.equal(executionBody(plan, verification, approval, approval.confirmation, approval.confirmation), null);
  assert.equal(executionBody(plan, { ...verification, planFingerprint: 'other' }, approval, approval.confirmation, approval.deleteConfirmation), null);
  const body = executionBody(plan, verification, approval, approval.confirmation, approval.deleteConfirmation);
  assert.deepEqual(body, { planFingerprint, approvalProof: approval.approvalProof, confirmation: approval.confirmation, deleteConfirmation: approval.deleteConfirmation });
  const failed = { ok: false, status: 'NEEDS_MANUAL_REVIEW', transactionId: 'tx-review' };
  assert.deepEqual(await executeGovernance(async (_, options) => {
    assert.deepEqual(JSON.parse(options.body), body);
    return failed;
  }, guildId, planFingerprint, body), failed);
});
