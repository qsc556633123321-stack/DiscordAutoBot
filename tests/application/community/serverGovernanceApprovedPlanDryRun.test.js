const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChannelType } = require('discord.js');
const { dryRunApprovedGovernancePlan } = require('../../../src/application/community/serverGovernanceApprovedPlanDryRun');
const { compileApprovedGovernancePlan } = require('../../../src/application/community/serverGovernanceApprovedPlanUseCase');
const { createApprovedGovernancePlan, createApprovedOperation, inventoryFingerprint } = require('../../../src/domain/community/serverGovernanceApprovedPlan');
const { createDiscordGuildStructureMutationGateway } = require('../../../src/infrastructure/discord/discordGuildStructureMutationGateway');
const channelOrderingPolicy = require('../../../src/domain/community/serverGovernanceOrdering');

const guildId = 'guild';
const roles = { everyone: guildId, member: 'member-id', owner: 'owner-id', admin: ['admin-id'], mod: 'mod-id' };
const desiredState = { resources: [
  { key: 'category:new', displayName: 'New category', type: 'category', parentKey: null, purpose: 'admin', owner: 'MANAGED_CANONICAL', lifecycle: 'persistent', legacyNames: [], accessProfile: null, accessRoleKey: null },
  { key: 'channel:new', displayName: 'new-channel', type: 'text', parentKey: 'category:new', purpose: 'admin', owner: 'MANAGED_CANONICAL', lifecycle: 'persistent', legacyNames: [], accessProfile: null, accessRoleKey: null }
] };
const oldCategory = { id: 'old-category', type: 'category', name: 'Old category', parentId: null, parentCanonicalKey: null, purpose: 'unknown', owner: 'MANAGED_CANONICAL', lifecycle: 'deprecated', replacementKey: 'category:new', permissionSummary: [] };
const oldChild = { ...oldCategory, id: 'old-child', type: 'text', name: 'old-child', parentId: oldCategory.id, replacementKey: 'channel:new' };
const inventory = [oldCategory, oldChild];
const compile = (snapshot) => compileApprovedGovernancePlan({ guildId, inventory: snapshot, rolesByKey: roles, desiredState, decisions: [] });
const plan = compile(inventory);
function inputs(savedPlan = plan, snapshot = inventory) {
  return {
    guildId,
    planRecord: JSON.parse(JSON.stringify({ plan: savedPlan, storageStatus: 'ACTIVE' })),
    freshInventory: snapshot,
    freshRolesByKey: roles,
    currentDesiredState: desiredState,
    currentDecisions: []
  };
}
const resign = (operations, base = plan) => createApprovedGovernancePlan({ ...base, operations });

test('projects compiled, JSON-round-tripped operations using execution dependency order without mutating inputs', () => {
  const [createCategory, createChild, deleteChild, deleteCategory] = plan.operations;
  const reordered = resign([createChild, createCategory, deleteCategory, deleteChild]);
  const context = inputs(reordered);
  const before = JSON.stringify(context);
  const result = dryRunApprovedGovernancePlan(context);
  assert.equal(result.status, 'VALID', result.blockers.join(', '));
  assert.equal(result.writes, 0);
  assert.equal(result.planFingerprint, reordered.planFingerprint);
  assert.deepEqual(result.operations.map(({ operationId }) => operationId), [
    'CREATE_CATEGORY:category:new', 'CREATE_CHANNEL:channel:new', 'DELETE_CHANNEL:old-child', 'DELETE_CATEGORY:old-category'
  ]);
  assert.deepEqual(result.operations[1].permission.principalBindings, createChild.permission.principalBindings);
  assert.deepEqual(result.summary, { created: 2, moved: 0, renamed: 0, permissionChanged: 0, reordered: 0, deletedChannels: 1, deletedCategories: 1 });
  assert.equal(JSON.stringify(context), before);
});

const orderingId = 'REORDER_CHANNELS:bounded';
const memberA = { id: '10', key: 'channel:a' };
const memberB = { id: '30', key: 'channel:b' };
const category = { id: '40', type: ChannelType.GuildCategory, key: 'category:order', position: 0, parentId: null };
const orderingOperation = (overrides = {}, dependencies = []) => createApprovedOperation({
  operationId: orderingId,
  type: 'REORDER_CHANNELS',
  ordering: { groups: [{ parentId: category.id, parentKey: category.key, type: 'text', members: [memberA, memberB], ...overrides }] },
  dependencies
});

async function orderingFixture({ fixedPosition = 1, protectMember = false, duplicateKey } = {}) {
  const rows = [
    category,
    { ...memberB, type: ChannelType.GuildText, position: 0, parentId: category.id },
    { id: '20', type: ChannelType.GuildAnnouncement, key: 'channel:fixed', position: fixedPosition, parentId: category.id },
    { ...memberA, type: ChannelType.GuildText, position: 2, parentId: category.id }
  ];
  if (duplicateKey) rows.push({ ...category, id: '50', key: duplicateKey, position: 1 });
  const channels = new Map(rows.map(row => [row.id, {
    ...row, rawPosition: row.position, permissionOverwrites: { cache: new Map() }
  }]));
  let writes = 0;
  const unexpectedWrite = () => { writes += 1; assert.fail('dry run attempted a Discord write'); };
  const gateway = createDiscordGuildStructureMutationGateway({
    channelOrderingPolicy,
    resolveGuild: () => ({
      id: guildId,
      channels: { fetch: async () => channels, setPositions: unexpectedWrite, create: unexpectedWrite },
      roles: { fetch: async () => new Map() },
      systemChannelId: protectMember ? memberA.id : null
    }),
    classifyResource: row => ({ canonicalKey: row.key, owner: 'MANAGED_CANONICAL', lifecycle: 'persistent' })
  });
  const { inventory: snapshot } = await gateway.readExecutionSnapshot({ guildId, fresh: true });
  snapshot.forEach(Object.freeze);
  return { gateway, snapshot, writes: () => writes };
}

function orderingInputs(operations, snapshot) {
  return inputs(resign(operations, { ...plan, inventoryFingerprint: inventoryFingerprint(snapshot) }), snapshot);
}

test('previews approved sibling order accepted by executor preparation while keeping fixed slots and inputs unchanged', async () => {
  const { gateway, snapshot, writes } = await orderingFixture();
  const operation = orderingOperation();
  const context = orderingInputs([operation], snapshot);
  const before = JSON.stringify(context);
  const result = dryRunApprovedGovernancePlan(context);
  assert.equal(result.status, 'VALID', result.blockers.join(', '));
  assert.deepEqual(result.operations, [operation]);
  assert.equal(result.summary.reordered, 1);
  assert.equal(result.writes, 0);
  assert.equal(JSON.stringify(context), before);

  const prepared = await gateway.prepareChannelOrdering({ guildId, operation: result.operations[0], createdIds: new Map() });
  assert.deepEqual(prepared.positions, [{ channel: memberA.id, position: 0 }, { channel: memberB.id, position: 2 }]);
  assert.equal(prepared.expected.find(row => row.id === '20').position, 1);
  assert.equal(writes(), 0);
});

test('blocks the same unsafe reorderings as executor preparation', async (t) => {
  for (const [label, fixture, group] of [
    ['fixed sibling displaced by snowflake tie-break', { fixedPosition: 0 }, {}],
    ['missing raw position on a fixed sibling', { fixedPosition: null }, {}],
    ['protected selected channel', { protectMember: true }, {}],
    ['wrong parent identity', {}, { parentKey: 'category:other' }],
    ['ambiguous parent identity', { duplicateKey: category.key }, {}],
    ['wrong member identity', {}, { members: [memberA, { ...memberB, key: 'channel:other' }] }],
    ['ambiguous member identity outside the group', { duplicateKey: memberA.key }, {}],
    ['member has no preceding create', {}, { members: [memberA, { ...memberB, id: null }] }]
  ]) {
    await t.test(label, async () => {
      const { gateway, snapshot, writes } = await orderingFixture(fixture);
      const operation = orderingOperation(group);
      const result = dryRunApprovedGovernancePlan(orderingInputs([operation], snapshot));
      assert.deepEqual(result.blockers, [`RESOURCE_PRECONDITION_FAILED:${orderingId}`]);
      assert.deepEqual(result.operations, []);
      assert.equal(result.summary.reordered, 0);
      assert.equal(result.writes, 0);
      await assert.rejects(gateway.prepareChannelOrdering({ guildId, operation, createdIds: new Map() }), {
        code: 'RESOURCE_PRECONDITION_FAILED', writeNotApplied: true
      });
      assert.equal(writes(), 0);
    });
  }
});

test('does not guess positions after an earlier create or move changes a selected sibling group', async () => {
  const { snapshot } = await orderingFixture();
  const create = createApprovedOperation({
    operationId: 'CREATE_CHANNEL:channel:new',
    type: 'CREATE_CHANNEL',
    canonicalTargetKey: 'channel:new',
    expectedSnapshot: { type: 'text', owner: 'MANAGED_CANONICAL', parentCanonicalKey: category.key }
  });
  const move = createApprovedOperation({
    operationId: 'MOVE_RESOURCE:10',
    type: 'MOVE_RESOURCE',
    resourceId: memberA.id,
    expectedSnapshot: { type: 'text', parentCanonicalKey: category.key }
  });
  const withMemberAtRoot = snapshot.map(row => row.id === memberA.id ? { ...row, parentId: null } : row);
  for (const [context, reason] of [
    [orderingInputs([orderingOperation({ members: [memberA, { key: 'channel:new', id: null }] }, [create.operationId]), create], snapshot), 'PROJECTED_ORDERING_POSITIONS_UNAVAILABLE'],
    [orderingInputs([orderingOperation({}, [move.operationId]), move], withMemberAtRoot), 'PROJECTED_ORDERING_POSITIONS_UNAVAILABLE']
  ]) {
    const result = dryRunApprovedGovernancePlan(context);
    assert.deepEqual(result.blockers, [`${reason}:${orderingId}`]);
    assert.deepEqual(result.operations, []);
    assert.equal(result.writes, 0);
  }
});

test('rejects position drift and tampered ordering before projection', async () => {
  const { snapshot } = await orderingFixture();
  const stale = orderingInputs([orderingOperation()], snapshot);
  stale.freshInventory = snapshot.map(row => row.id === '20' ? { ...row, position: 3 } : row);
  assert.deepEqual(dryRunApprovedGovernancePlan(stale).blockers, ['PLAN_STALE']);

  const tampered = orderingInputs([orderingOperation()], snapshot);
  tampered.planRecord.plan.operations[0].ordering.groups[0].members.reverse();
  assert.deepEqual(dryRunApprovedGovernancePlan(tampered).blockers, ['PLAN_INTEGRITY_FAILED']);
});

test('rejects missing, superseded, tampered, or outdated records without a partial projection', () => {
  const context = inputs();
  const tampered = inputs();
  tampered.planRecord.plan.operations[0].expectedSnapshot.name = 'unapproved name';
  const obsolete = inputs();
  obsolete.planRecord.plan.schemaVersion -= 1;
  for (const [value, reason] of [
    [{ ...context, planRecord: null }, 'PLAN_NOT_FOUND'],
    [{ ...context, guildId: 'other-guild' }, 'PLAN_GUILD_MISMATCH'],
    [{ ...context, planRecord: { ...context.planRecord, storageStatus: 'SUPERSEDED' } }, 'PLAN_SUPERSEDED'],
    [tampered, 'PLAN_INTEGRITY_FAILED'],
    [obsolete, 'PLAN_INTEGRITY_FAILED'],
    [{ ...context, freshInventory: [] }, 'PLAN_STALE'],
    [{ ...context, freshRolesByKey: { ...roles, admin: ['different-role'] } }, 'PLAN_PRINCIPALS_CHANGED'],
    [{ ...context, currentDesiredState: { resources: [] } }, 'PLAN_OBSOLETE'],
    [{ ...context, currentDecisions: [{ resourceId: 'old-child', decision: 'KEEP' }] }, 'PLAN_DECISIONS_CHANGED'],
    [{ ...context, freshRolesByKey: undefined }, 'DRY_RUN_CONTEXT_UNAVAILABLE']
  ]) {
    const result = dryRunApprovedGovernancePlan(value);
    assert.equal(result.status, 'BLOCKED');
    assert.deepEqual(result.blockers, [reason]);
    assert.deepEqual(result.operations, []);
    assert.equal(result.writes, 0);
  }
  assert.equal(dryRunApprovedGovernancePlan(inputs(resign([]))).status, 'VALID');
});

test('fails closed on protected resources, invalid dependencies, missing parents and nonempty projected categories', () => {
  const [createCategory, createChild, deleteChild, deleteCategory] = plan.operations;
  const protectedChild = { ...oldChild, purpose: 'runtime_voice' };
  const protectedInventory = [oldCategory, protectedChild];
  const protectedPlan = resign([deleteChild], compile(protectedInventory));
  const cases = [
    [inputs(protectedPlan, protectedInventory), 'PROTECTED_RESOURCE:DELETE_CHANNEL:old-child'],
    [inputs(resign([deleteCategory])), 'DEPENDENCY_FAILURE'],
    [inputs(resign([createApprovedOperation({ ...createChild, dependencies: [] })])), 'PROJECTED_PARENT_UNRESOLVED:CREATE_CHANNEL:channel:new'],
    [inputs(resign([createCategory, createApprovedOperation({ ...deleteCategory, dependencies: [] })])), 'UNEXPECTED_CHILD_RESOURCE:DELETE_CATEGORY:old-category']
  ];
  for (const [context, reason] of cases) {
    const result = dryRunApprovedGovernancePlan(context);
    assert.deepEqual(result.blockers, [reason]);
    assert.deepEqual(result.operations, []);
    assert.equal(result.writes, 0);
  }
});
