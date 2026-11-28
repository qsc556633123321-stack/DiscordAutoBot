const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { test } = require('node:test');
const { createJsonGovernanceExecutionTransactionStore } = require('../../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { createExecuteApprovedGovernancePlanUseCase } = require('../../../src/application/community/executeApprovedGovernancePlanUseCase');
const { createApprovedGovernancePlan, createApprovedOperation, inventoryFingerprint, decisionSetFingerprint, desiredStateFingerprint } = require('../../../src/domain/community/serverGovernanceApprovedPlan');
const { requiredConfirmation } = require('../../../src/domain/community/governanceExecutionTransaction');

const guildId = '123456789012345678', actorId = 'admin';
const freshDesiredState = { resources: [] }, freshDecisions = [];
const expected = { type: 'text', name: 'new-channel' };
function request(key = 'new-channel') {
  const plan = createApprovedGovernancePlan({
    guildId, compiledBy: actorId, compiledAt: '2026-11-28T00:00:00Z',
    inventoryFingerprint: inventoryFingerprint([]), decisionSetFingerprint: decisionSetFingerprint(freshDecisions),
    desiredStateFingerprint: desiredStateFingerprint(freshDesiredState),
    operations: [createApprovedOperation({ operationId: 'create', type: 'CREATE_CHANNEL', canonicalTargetKey: key, expectedSnapshot: expected })]
  });
  return { guildId, actorId, freshDesiredState, freshDecisions, planRecord: { plan, storageStatus: 'ACTIVE' }, confirmation: requiredConfirmation({ guildId, actorId, planFingerprint: plan.planFingerprint }) };
}
function gateway(overrides = {}) {
  const unexpected = async () => assert.fail('unexpected Discord operation');
  return { readInventory: async () => [], readResourceState: unexpected, createChannel: unexpected, createCategory: unexpected, moveResource: unexpected, renameResource: unexpected, updatePermissions: unexpected, deleteChannel: unexpected, deleteCategory: unexpected, ...overrides };
}

if (process.argv[2] === 'worker') {
  const [, , , phase, filePath] = process.argv;
  const store = createJsonGovernanceExecutionTransactionStore({ filePath });
  function stop(at) {
    if (phase !== at) return;
    process.send(at);
    // The parent terminates the process with the executor still at this boundary.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  const transactionStore = { ...store, updateTransaction(input) {
    if (input.patch.pendingWrite?.phase === 'DISPATCHED') stop('BEFORE_INTENT');
    if (input.patch.status === 'SUCCEEDED') stop('BEFORE_COMMIT');
    store.updateTransaction(input);
    if (input.patch.pendingWrite?.phase === 'DISPATCHED') stop('BEFORE_DISPATCH');
    if (input.patch.pendingWrite?.phase === 'AWAITING_VERIFICATION') stop('BEFORE_READBACK');
  } };
  const mutationGateway = gateway({
    async createChannel() {
      fs.writeFileSync(filePath + '.fake-discord', 'applied', { flag: 'wx' });
      stop('AFTER_DISPATCH');
      return { resourceId: 'created-id' };
    },
    async readResourceState() { return { ...expected, id: 'created-id' }; }
  });
  createExecuteApprovedGovernancePlanUseCase({ transactionStore, mutationGateway, executionEnabled: true })
    .execute(request()).catch(error => { console.error(error); process.exit(2); });
} else {
  for (const phase of ['BEFORE_INTENT', 'BEFORE_DISPATCH', 'AFTER_DISPATCH', 'BEFORE_READBACK', 'BEFORE_COMMIT']) {
    test('executor process recovery at ' + phase, { timeout: 15000 }, async () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-executor-'));
      const filePath = path.join(directory, 'journal.json');
      const child = fork(__filename, ['worker', phase, filePath]);
      const exited = once(child, 'exit');
      let timer;
      try {
        assert.equal(await Promise.race([
          once(child, 'message').then(([message]) => message),
          exited.then(([code]) => 'exited:' + code),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('worker did not reach checkpoint')), 7000); })
        ]), phase);
        const transactionStore = createJsonGovernanceExecutionTransactionStore({ filePath });
        assert.equal(transactionStore.recoverInterrupted({ guildId }), 0);
        assert.equal(transactionStore.acquireLock({ guildId: 'guild-b', ownerToken: 'different-guild' }), false);
        assert.equal(transactionStore.findActiveTransaction({ guildId }).status, 'EXECUTING');
        assert.equal(child.kill('SIGKILL'), true);
        await exited;
        assert.equal(transactionStore.recoverInterrupted({ guildId }), 1);
        assert.equal(transactionStore.recoverInterrupted({ guildId }), 0);
        const held = transactionStore.findActiveTransaction({ guildId });
        assert.equal(held.status, 'INTERRUPTED_REQUIRES_REVIEW');
        assert.equal(fs.existsSync(filePath + '.fake-discord'), !['BEFORE_INTENT', 'BEFORE_DISPATCH'].includes(phase));
        assert.equal(held.pendingWrite?.phase, { BEFORE_DISPATCH: 'DISPATCHED', AFTER_DISPATCH: 'DISPATCHED', BEFORE_READBACK: 'AWAITING_VERIFICATION' }[phase]);
        const executor = createExecuteApprovedGovernancePlanUseCase({ transactionStore, mutationGateway: gateway(), executionEnabled: true });
        for (const key of ['new-channel', 'different-plan']) assert.equal((await executor.execute(request(key))).finalVerification.code, 'EXECUTION_LOCKED');
        const [review] = transactionStore.listReviewHolds({ guildId });
        const acknowledgement = { guildId, transactionId: held.transactionId, observedHash: review.evidenceHash, actorId, reason: 'Reconciled against isolated gateway evidence' };
        assert.throws(() => transactionStore.acknowledgeReview({ ...acknowledgement, observedHash: 'stale' }), /no longer matches/);
        if (phase === 'AFTER_DISPATCH') {
          const cli = require.resolve('../../../scripts/review-governance-transaction');
          const inspected = spawnSync(process.execPath, [cli, 'inspect', filePath, guildId], { encoding: 'utf8', timeout: 5000 });
          assert.equal(inspected.status, 0, inspected.stderr);
          assert.equal(JSON.parse(inspected.stdout)[0].evidenceHash, review.evidenceHash);
          const result = spawnSync(process.execPath, [cli, 'acknowledge', filePath, guildId, held.transactionId, review.evidenceHash, actorId, acknowledgement.reason], { encoding: 'utf8', timeout: 5000 });
          assert.equal(result.status, 0, result.stderr);
        } else transactionStore.acknowledgeReview(acknowledgement);
        assert.throws(() => transactionStore.acknowledgeReview(acknowledgement), /no longer matches/);
        assert.equal(transactionStore.listReviewHolds({ guildId }).length, 0);
        assert.equal((await executor.execute(request())).finalVerification.code, 'PLAN_REVIEWED_DO_NOT_REPLAY');
        assert.equal(transactionStore.listAudit({ guildId }).at(-1).observedHash, review.evidenceHash);
      } finally {
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await exited;
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });
  }
}
