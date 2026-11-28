import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHistorySections, readGovernance } from './governance.mjs';

const guildId = 'guild-a';
const history = { ok: true, guildId, plans: [], decisions: [], audit: [], transactions: [] };
const readHistory = (data) => readGovernance(async () => data, 'history', guildId);

test('reads the selected guild history without caching or writes', async () => {
  const controller = new AbortController();
  const result = await readGovernance(async (path, options) => {
    assert.equal(path, '/api/guilds/guild%2Fa/governance-history');
    assert.deepEqual(options, { method: 'GET', cache: 'no-store', signal: controller.signal });
    return { ...history, guildId: 'guild/a' };
  }, 'history', 'guild/a', controller.signal);
  assert.equal(result.status, 'ready');
});

test('shows historical verification evidence and real transaction summaries', async () => {
  const timestamp = '2026-11-29T02:00:00Z';
  const planFingerprint = 'fingerprint-a';
  const failed = { guildId, event: 'PLAN_VERIFICATION_FAILED', planFingerprint, timestamp, blockers: ['SNAPSHOT_DRIFT'] };
  const passed = { ...failed, event: 'PLAN_VERIFICATION_PASSED', timestamp: '2026-11-29T01:00:00Z', blockers: [] };
  const interrupted = { transactionId: 'tx-2', planFingerprint, status: 'INTERRUPTED_REQUIRES_REVIEW', startedAt: timestamp, finishedAt: null, requiresReview: true };
  const succeeded = { ...interrupted, transactionId: 'tx-1', status: 'SUCCEEDED', startedAt: passed.timestamp, finishedAt: timestamp, requiresReview: false };
  const result = await readHistory({
    ...history,
    audit: [passed, { event: 'PLAN_COMPILED', timestamp }, failed],
    transactions: [succeeded, interrupted]
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(buildHistorySections(result.data), {
    plans: [],
    verifications: [failed, passed],
    transactions: [interrupted, succeeded]
  });
});

test('separates unsupported and empty summaries from invalid or unauthorized history', async () => {
  const { transactions, ...legacyHistory } = history;
  assert.equal(buildHistorySections((await readHistory(legacyHistory)).data).transactions, null);
  assert.deepEqual(buildHistorySections((await readHistory(history)).data).transactions, []);
  for (const input of [{ ...history, guildId: 'guild-b' }, { ...history, transactions: null },
    { ...history, transactions: [{ transactionId: 'tx', status: 'SUCCEEDED', requiresReview: 'false' }] },
    { ...history, audit: [{ guildId: 'guild-b', event: 'PLAN_VERIFICATION_PASSED', planFingerprint: 'f', timestamp: '2026-11-29' }] }]) {
    assert.deepEqual(await readHistory(input), { status: 'error', error: 'invalid_response' });
  }
  assert.deepEqual(await readHistory({ ...history, ok: false, error: 'guild_management_required' }),
    { status: 'error', error: 'guild_management_required' });
});

test('discards a response that arrives after the request is aborted', async () => {
  const controller = new AbortController();
  let respond;
  const request = readGovernance(() => new Promise((resolve) => { respond = resolve; }), 'history', guildId, controller.signal);
  controller.abort();
  respond(history);
  assert.equal(await request, null);
});
