const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRestGovernanceGuildResolver } = require('../../../apps/api/governance-execution');
const { compileApprovedGovernancePlan } = require('../../../src/application/community/serverGovernanceApprovedPlanUseCase');
const { createGovernanceExecutionIdentityOptions } = require('../../../src/composition/serverGovernanceExecutionFeature');
const { createServerGovernanceExecutionSafetyFeature } = require('../../../src/composition/serverGovernanceExecutionSafetyFeature');
const { createDiscordGovernancePlanExecutionAdapter } = require('../../../src/infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { createApprovedGovernancePlan, createApprovedOperation, decisionSetFingerprint, desiredStateFingerprint, inventoryFingerprint, isApprovedPlanFingerprintValid } = require('../../../src/domain/community/serverGovernanceApprovedPlan');
const { buildFullGuildDesiredState } = require('../../../src/domain/community/serverGovernanceDesiredState');
const { requiredConfirmation, requiredDeleteConfirmation } = require('../../../src/domain/community/governanceExecutionTransaction');
const { projectChannelPositions } = require('../../../src/domain/community/serverGovernanceOrdering');

const [guildId, actorId, a, b, fixed, doomed] = Array.from({ length: 6 }, (_, index) => String(123456789012345670n + BigInt(index)));
const desiredState = buildFullGuildDesiredState();
const [first, second] = desiredState.resources.filter(row => row.type === 'category');
const base = '/guilds/' + guildId;

async function fixture({ outcome = 'success', drift = false, afterOrdering = false, driftDuringRename = false } = {}) {
  const row = (id, name, position, type = 4) => ({ id, name, position, type, permission_overwrites: [] });
  const rows = new Map([
    [a, row(a, first.displayName, 3)], [b, row(b, second.displayName, 0)],
    [fixed, row(fixed, 'Fixed category', 1)], [doomed, row(doomed, 'Unrelated channel', 4, 0)]
  ]);
  rows.get(fixed).permission_overwrites = [{ id: b, type: 0, allow: '0', deny: '1024' }, { id: a, type: 0, allow: '1024', deny: '0' }];
  if (driftDuringRename) rows.get(a).name = 'previous canonical name';
  const writes = [];
  let transaction;
  const resolveGuild = createRestGovernanceGuildResolver(async (path, options) => {
    if (!options) {
      if (path === base) return { id: guildId, owner_id: actorId, rules_channel_id: afterOrdering ? null : doomed };
      if (path === base + '/channels') return [...rows.values()].reverse();
      if (path === base + '/roles') return [{ id: guildId, name: '@everyone', permissions: '0' }];
      if (path === base + '/members/' + actorId) return { user: { id: actorId }, roles: [] };
      if (path === '/users/@me') return { id: actorId };
    } else {
      writes.push({ path, ...options });
      if (driftDuringRename && path === '/channels/' + a && options.method === 'PATCH') {
        rows.get(a).name = options.body.name;
        rows.get(b).position = 9;
        return rows.get(a);
      }
      if (path === base + '/channels' && options.method === 'PATCH') {
        assert.equal(transaction.pendingWrite.phase, 'DISPATCHED');
        if (outcome === 'timeout') throw new Error('Discord response unavailable');
        for (const { id, position } of options.body) rows.get(id).position = position;
        if (outcome === 'mismatch') rows.get(fixed).position = 2;
        return null;
      }
      if (afterOrdering && path === '/channels/' + doomed && options.method === 'DELETE') {
        assert.equal(transaction.pendingWrite.operationId, 'delete');
        throw Object.assign(new Error('delete request rejected'), { writeNotApplied: true });
      }
    }
    assert.fail('Unexpected fake Discord request: ' + path);
  });
  const classifyResource = channel => channel.id === fixed ? { owner: 'SYSTEM_PROTECTED' }
    : driftDuringRename && channel.id === a ? { owner: 'MANAGED_CANONICAL', canonicalKey: first.key, lifecycle: 'persistent' } : {};
  const adapter = createDiscordGovernancePlanExecutionAdapter(createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState }));
  const inventory = await adapter.readInventory({ guildId });
  assert.equal(inventory.find(row => row.id === doomed).orderProtected, !afterOrdering);
  const order = createApprovedOperation({
    operationId: 'order', type: 'REORDER_CHANNELS', ordering: { groups: [{ parentKey: null, parentId: null, type: 'category', members: [{ key: first.key, id: a }, { key: second.key, id: b }] }] }
  });
  const operations = [order];
  if (driftDuringRename) operations.unshift(createApprovedOperation({ operationId: 'rename', type: 'RENAME_RESOURCE', resourceId: a,
    canonicalTargetKey: first.key, currentSnapshot: inventory.find(item => item.id === a), expectedSnapshot: { type: 'category', name: first.displayName } }));
  if (afterOrdering) operations.push(createApprovedOperation({
    operationId: 'delete', type: 'DELETE_CHANNEL', resourceId: doomed, currentSnapshot: inventory.find(item => item.id === doomed), dependencies: ['order']
  }));
  const plan = createApprovedGovernancePlan({
    guildId, inventoryFingerprint: inventoryFingerprint(inventory), desiredStateFingerprint: desiredStateFingerprint(desiredState),
    decisionSetFingerprint: decisionSetFingerprint([]), operations
  });
  const service = createServerGovernanceExecutionSafetyFeature({
    resolveGuild, classifyResource, configuration: { governanceEnabled: true, executionEnabled: true },
    planStore: { loadLatestPlan: () => ({ plan, storageStatus: 'ACTIVE' }) },
    decisionStore: { listDecisions: () => [] },
    transactionStore: {
      acquireLock: () => true, releaseLock() {}, findSucceededPlan: () => null, findActiveTransaction: () => null,
      createTransaction: ({ transaction: initial }) => { transaction = initial; },
      updateTransaction({ patch }) {
        Object.assign(transaction, patch);
        if (drift && patch.pendingWrite?.phase === 'DISPATCHED') rows.get(fixed).name = 'Externally renamed';
      },
      recordAudit() {}, recoverInterrupted: () => 0
    }
  }).serverGovernanceExecutionSafety;
  return {
    adapter, inventory, order, rows, writes, readTransaction: () => transaction,
    execute: () => service.execute({
      guildId, actorId, confirmation: requiredConfirmation({ guildId, actorId, planFingerprint: plan.planFingerprint }),
      deleteConfirmation: requiredDeleteConfirmation({ guildId, actorId, planFingerprint: plan.planFingerprint, deleteTargets: ['delete:' + doomed] })
    })
  };
}

test('composition applies one position-only batch, leaving fixed siblings in place', async () => {
  const f = await fixture();
  const receipt = await f.execute();
  assert.equal(receipt.status, 'SUCCEEDED');
  assert.deepEqual(f.writes, [{ path: base + '/channels', method: 'PATCH', body: [{ id: a, position: 0 }, { id: b, position: 3 }] }]);
  assert.equal(f.rows.get(fixed).position, 1);
  assert.equal(f.readTransaction().pendingWrite, null);
});

test('mismatched read-back retains observed evidence and blocks a later delete', async () => {
  const f = await fixture({ outcome: 'mismatch', afterOrdering: true });
  const receipt = await f.execute();
  assert.equal(receipt.status, 'INTERRUPTED_REQUIRES_REVIEW', receipt.finalVerification?.code);
  assert.equal(receipt.finalVerification.code, 'POSTCONDITION_FAILED');
  assert.deepEqual(receipt.irreversibleOperationsCompleted, []);
  assert.equal(f.writes.length, 1);
  assert.equal(f.readTransaction().pendingWrite.phase, 'AWAITING_VERIFICATION');
  assert.equal(f.readTransaction().reviewEvidence.observed.find(row => row.id === fixed).position, 2);
});

test('fresh dispatch read detects unrelated channel drift without writing', async () => {
  const f = await fixture({ drift: true });
  const receipt = await f.execute();
  assert.equal(receipt.status, 'INTERRUPTED_REQUIRES_REVIEW');
  assert.equal(receipt.finalVerification.code, 'RESOURCE_PRECONDITION_FAILED');
  assert.deepEqual(f.writes, []);
  assert.equal(f.readTransaction().reviewEvidence.observed.find(row => row.id === fixed).name, 'Externally renamed');
});

test('an earlier verified rename does not authorize unrelated ordering drift', async () => {
  const f = await fixture({ driftDuringRename: true });
  const receipt = await f.execute();
  assert.equal(receipt.status, 'INTERRUPTED_REQUIRES_REVIEW');
  assert.equal(receipt.finalVerification.code, 'RESOURCE_PRECONDITION_FAILED');
  assert.deepEqual(f.writes.map(row => row.path), ['/channels/' + a]);
  assert.equal(f.readTransaction().reviewEvidence.observed.find(row => row.id === b).position, 9);
});

test('an uncertain PATCH remains journaled and is neither retried nor compensated', async () => {
  const f = await fixture({ outcome: 'timeout' });
  const receipt = await f.execute();
  assert.equal(receipt.status, 'INTERRUPTED_REQUIRES_REVIEW');
  assert.equal(receipt.finalVerification.code, 'WRITE_OUTCOME_UNCONFIRMED');
  assert.equal(f.writes.length, 1);
  assert.equal(f.readTransaction().pendingWrite.phase, 'DISPATCHED');
});

test('a later rejected delete keeps completed ordering evidence for manual rollback', async () => {
  const f = await fixture({ afterOrdering: true });
  const receipt = await f.execute();
  assert.equal(receipt.status, 'PARTIAL_ROLLBACK');
  assert.deepEqual(receipt.rollbackResults.map(row => [row.operationId, row.failure.code]), [['order', 'ORDERING_REQUIRES_MANUAL_REVIEW']]);
  assert.deepEqual(f.writes.map(row => row.method), ['PATCH', 'DELETE']);
  assert.equal(f.readTransaction().orderingEvidence.ordering.before.find(row => row.id === a).position, 3);
});

test('positions for unresolved planned members use only the transaction-created IDs', async () => {
  const f = await fixture();
  const [group] = f.order.ordering.groups;
  const operation = { ...f.order, ordering: { groups: [{ ...group, members: [group.members[0], { ...group.members[1], id: null }] }] } };
  const prepare = createdIds => f.adapter.prepareChannelOrdering({ guildId, operation, createdIds });
  await assert.rejects(prepare(new Map()), { code: 'RESOURCE_PRECONDITION_FAILED' });
  const ordering = await prepare(new Map([[second.key, b]]));
  assert.deepEqual(ordering.positions, [{ channel: a, position: 0 }, { channel: b, position: 3 }]);
  assert.deepEqual(f.writes, []);
});

test('compiler binds declared member order and raw inventory positions', async () => {
  const f = await fixture();
  const compile = (resources, inventory = f.inventory.filter(row => row.id !== doomed)) =>
    compileApprovedGovernancePlan({ guildId, inventory, desiredState: { resources } });
  const plan = compile([first, second]);
  assert.deepEqual(plan.operations.map(operation => operation.type), ['REORDER_CHANNELS']);
  assert.deepEqual(plan.operations[0].ordering, f.order.ordering);
  const [group] = plan.operations[0].ordering.groups;
  const tampered = { ...plan, operations: [{ ...plan.operations[0], ordering: { groups: [{ ...group, members: [...group.members].reverse() }] } }] };
  assert.equal(isApprovedPlanFingerprintValid(tampered), false);
  assert.equal(compile([second, first]).status, 'NO_CHANGES');
  assert.notEqual(compile([first, second], f.inventory.filter(row => row.id !== doomed).map(row => row.id === fixed ? { ...row, position: 2 } : row)).planFingerprint, plan.planFingerprint);
});

test('unrepresentable snowflake ties are rejected rather than shifting a fixed sibling', () => {
  assert.throws(() => projectChannelPositions([
    { id: a, position: 1 }, { id: b, position: 1 }, { id: fixed, position: 2 }
  ], [fixed, a]), /fixed sibling|position tie/);
});
