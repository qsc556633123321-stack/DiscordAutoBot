const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ChannelType, PermissionFlagsBits: flags, PermissionsBitField } = require('discord.js');
const { buildFullGuildDesiredState } = require('../../src/domain/community/serverGovernanceDesiredState');
const { buildFullGuildGovernancePreview } = require('../../src/application/community/createServerGovernancePlanUseCase');
const { compileApprovedGovernancePlan } = require('../../src/application/community/serverGovernanceApprovedPlanUseCase');
const { dryRunWithExecutionPreconditions } = require('../../src/application/community/serverGovernanceApprovedPlanDryRun');
const { createApprovedGovernancePlan, createApprovedOperation, inventoryFingerprint, desiredStateFingerprint, decisionSetFingerprint } = require('../../src/domain/community/serverGovernanceApprovedPlan');
const { createResourceFingerprint } = require('../../src/domain/community/serverGovernanceReviewDecisionPolicy');
const { ROLES } = require('../../src/domain/community/communityArchitectureV3');
const GAME_REGISTRY = require('../../src/domain/games/gameRegistry');
const { getGameRoleKey, getGameRoleName } = require('../../src/domain/games/gameAccessPolicy');
const { createGovernanceExecutionIdentityOptions } = require('../../src/composition/serverGovernanceExecutionFeature');
const { createServerGovernanceExecutionSafetyFeature } = require('../../src/composition/serverGovernanceExecutionSafetyFeature');
const { createServerGovernanceApprovedPlanFeature } = require('../../src/composition/serverGovernanceApprovedPlanFeature');
const { createServerGovernanceReviewFeature } = require('../../src/composition/serverGovernanceReviewFeature');
const { createJsonGovernanceApprovedPlanStore } = require('../../src/infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { createJsonGovernanceReviewDecisionStore } = require('../../src/infrastructure/storage/jsonGovernanceReviewDecisionStore');
const { createJsonGovernanceExecutionTransactionStore } = require('../../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');
const { createServerGovernanceExecuteCommand } = require('../../src/presentation/commands/serverGovernanceExecuteCommand');
const { createDashboardApp } = require('../../apps/api/server');
const { createGovernanceWorkflow } = require('../../apps/api/governance-workflow');
const { createDashboardSessionStore } = require('../../apps/api/dashboardSessionStore');
const { compareChannelPositions } = require('../../src/domain/community/serverGovernanceOrdering');
const { createDiscordGuildChannelInventoryAdapter } = require('../../src/infrastructure/discord/discordGuildChannelInventoryAdapter');
const { createDiscordGuildStructureMutationGateway } = require('../../src/infrastructure/discord/discordGuildStructureMutationGateway');
const { createDiscordGovernancePlanExecutionAdapter } = require('../../src/infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { effectiveGovernancePermissions } = require('../../src/infrastructure/discord/discordGovernanceEffectivePermissions');

const guildId = '123456789012345678';
const ownerId = '123456789012345679';
const desiredState = buildFullGuildDesiredState();
const sharedAreas = {
  entry: ['welcome', 'rules', 'announcements', 'guide', 'roles'],
  community: ['general'],
  game_center: ['game_lfg', 'game_suggestions', 'game_database'],
  interests: ['dev', 'invest', 'creator', 'night'],
  support: ['ticket_open'],
  admin: ['admin_logs', 'bot_logs', 'moderation', 'bot_control']
};
const sharedKeys = Object.entries(sharedAreas).flatMap(([category, children]) => [
  `category:${category}`, ...children.map(key => `channel:${key}`)
]);
const channelTypes = { category: ChannelType.GuildCategory, text: ChannelType.GuildText, voice: ChannelType.GuildVoice };
const resourceId = key => `fixture:${key}`;
const preview = (inventory, decisions = []) => buildFullGuildGovernancePreview({ inventory, desiredState, decisions });
const compile = (inventory, decisions = [], rolesByKey = { ...require('../fixtures/community/server-governance-production-review-snapshot').governanceFixturePrincipals(guildId, desiredState), owner: ownerId }) => compileApprovedGovernancePlan({
  guildId, inventory, desiredState, decisions, compiledBy: 'b5-test', compiledAt: '2026-11-28T00:00:00Z',
  rolesByKey
});

function fakeChannel({ id, name, type, parentId = null, position = 0, rows = [] }) {
  return { id, name, type, parentId, position, permissionOverwrites: { cache: new Map(rows.map(row => [row.id, {
    ...row, allow: { bitfield: BigInt(row.allow) }, deny: { bitfield: BigInt(row.deny) }
  }])) } };
}

function fakeGuild({ channels = [], classifications = {} } = {}) {
  const cache = new Map(channels.map(channel => [channel.id, channel]));
  const everyone = { id: guildId, name: '@everyone', permissions: new PermissionsBitField([flags.ViewChannel, flags.SendMessages]) };
  const keys = ['guest', 'member', 'game', 'dev', 'invest', 'creator', 'night', 'mod', 'admin'];
  const roles = new Map([[guildId, everyone], ...ROLES.filter(({ key }) => keys.includes(key)).map(({ key, name }) => {
    const id = `role:${key}`;
    return [id, { id, name, permissions: new PermissionsBitField() }];
  })]);
  for (const game of GAME_REGISTRY) {
    const id = `role:${getGameRoleKey(game.id)}`;
    roles.set(id, { id, name: getGameRoleName(game), permissions: new PermissionsBitField() });
  }
  roles.set('bot-role', { id: 'bot-role', name: 'Fixture Bot', permissions: new PermissionsBitField(flags.Administrator) });
  const writes = [];
  const guild = { id: guildId, ownerId, channels: { cache, fetch: async () => new Map(cache), setPositions: async (positions) => {
    writes.push(positions);
    for (const { channel, position } of positions) cache.get(channel).position = position;
  } }, roles: { everyone, cache: roles, fetch: async () => new Map(roles) },
    members: { fetch: async ({ user }) => ({ id: user }), fetchMe: async () => ({ id: 'fixture-bot', roles: { cache: new Map([['bot-role', roles.get('bot-role')]]) } }) } };
  const options = createGovernanceExecutionIdentityOptions({ desiredState, classifyResource: channel => classifications[channel.id],
    resolveGuild: async id => { assert.equal(id, guildId); return guild; } });
  return { guild, options, roles, writes, inventory: () => createDiscordGuildChannelInventoryAdapter(options).readGuildInventory({ guildId }) };
}

function canonicalChannels() {
  const positions = new Map();
  return desiredState.resources.map(resource => {
    const position = positions.get(resource.parentKey) || 0;
    positions.set(resource.parentKey, position + 1);
    return fakeChannel({ id: resourceId(resource.key), name: resource.displayName, type: channelTypes[resource.type],
      parentId: resource.parentKey ? resourceId(resource.parentKey) : null, position });
  });
}

function decision(resource, value) {
  return { guildId, resourceId: resource.id, resourceFingerprint: createResourceFingerprint(resource), decision: value, schemaVersion: 1 };
}

function assertNoRemovalOrArchive(result) {
  for (const action of result.plan.actions) assert.doesNotMatch(action.action, /DELETE|ARCHIVE/, JSON.stringify(action));
}

test('B5 projects the six shared areas in category and child order without an archive', () => {
  const { projectedTree, plan } = preview([]);
  const shared = projectedTree.filter(node => !node.key.startsWith('category:game:'));
  assert.deepEqual(shared.map(node => [node.key, node.type, node.children.map(child => [child.key, child.type, child.children.length])]),
    Object.entries(sharedAreas).map(([category, children]) => [
      `category:${category}`, 'category', children.map(key => [`channel:${key}`, 'text', 0])
    ]));
  for (const resource of desiredState.resources) assert.doesNotMatch(`${resource.key} ${resource.displayName}`, /archive|\u5c01\u5b58/i);
  assertNoRemovalOrArchive({ plan });
});

test('B5 compiles deterministic shared-area work with creates before dependents and approved deletes last', async () => {
  const removed = new Set(['category:support', 'channel:ticket_open', 'channel:guide'].map(resourceId));
  const channels = canonicalChannels().filter(channel => !removed.has(channel.id));
  const legacy = fakeChannel({ id: 'reviewed-retired-text', name: 'retired text', type: ChannelType.GuildText });
  const inventory = await fakeGuild({ channels: [...channels, legacy], classifications: {
    [legacy.id]: { owner: 'MANAGED_CANONICAL', lifecycle: 'deprecated' }
  } }).inventory();
  const decisions = [decision(inventory.find(resource => resource.id === legacy.id), 'DELETE')];
  const plan = compile(inventory, decisions);
  assert.equal(plan.status, 'READY_FOR_EXECUTION_REVIEW');
  assert.deepEqual(plan.operations.map(({ type, canonicalTargetKey }) => [type, canonicalTargetKey]), [
    ['CREATE_CATEGORY', 'category:support'], ['CREATE_CHANNEL', 'channel:guide'], ['CREATE_CHANNEL', 'channel:ticket_open'],
    ['UPDATE_PERMISSIONS', 'category:support'], ['UPDATE_PERMISSIONS', 'channel:guide'],
    ['UPDATE_PERMISSIONS', 'channel:ticket_open'], ['DELETE_CHANNEL', null]
  ]);
  const byId = new Map(plan.operations.map((operation, index) => [operation.operationId, index]));
  for (const [index, operation] of plan.operations.entries()) {
    for (const dependency of operation.dependencies) assert.ok(byId.has(dependency) && byId.get(dependency) < index, dependency);
  }
  assert.deepEqual(plan.operations[2].dependencies, [plan.operations[0].operationId]);
  for (const [index, operation] of plan.operations.slice(3, 6).entries()) {
    assert.deepEqual(operation.dependencies, [plan.operations[index].operationId]);
  }
  assert.equal(plan.operations.at(-1).resourceId, legacy.id);
  assert.equal(plan.operations.at(-1).humanDecisionEvidence.decision, 'DELETE');
  assert.deepEqual(compile([...inventory].reverse(), decisions), plan);
});

test('B5 notices position-only drift instead of reporting an ordered guild as reconciled', async t => {
  for (const pair of [['category:entry', 'category:community'], ['channel:welcome', 'channel:rules']]) {
    await t.test(pair.join(' / '), async () => {
      const channels = canonicalChannels();
      assert.equal(compile(await fakeGuild({ channels }).inventory()).status, 'NO_CHANGES');
      const [first, second] = pair.map(key => channels.find(channel => channel.id === resourceId(key)));
      [first.position, second.position] = [second.position, first.position];
      const inventory = await fakeGuild({ channels }).inventory();
      assert.ok(inventory.find(row => row.id === first.id).position > inventory.find(row => row.id === second.id).position);
      assert.notEqual(compile(inventory).status, 'NO_CHANGES', 'Position-only drift needs a reorder operation or a review hold');
    });
  }
});

test('B4/B5 apply a full-Guild ordering via HTTP and reconcile; Discord cannot replay it', async t => {
  const channels = canonicalChannels();
  for (const type of ['category', 'text', 'voice']) {
    const groups = new Map();
    for (const channel of channels.filter(row => row.type === channelTypes[type])) {
      if (!groups.has(channel.parentId)) groups.set(channel.parentId, []);
      groups.get(channel.parentId).push(channel);
    }
    for (const group of groups.values()) {
      const positions = group.map(row => row.position).reverse();
      group.forEach((channel, index) => { channel.position = positions[index]; });
    }
  }
  channels.push(fakeChannel({ id: 'tempvoice', name: 'active room', type: ChannelType.GuildVoice, parentId: resourceId('category:community'), position: 100 }));
  channels.push(fakeChannel({ id: 'ticket', name: 'ticket-104', type: ChannelType.GuildText, parentId: resourceId('category:support'), position: 100 }));
  const unknownId = '123456789012345681';
  channels.push(fakeChannel({ id: unknownId, name: 'Unreviewed club', type: ChannelType.GuildText, position: 200 }));
  const fixture = fakeGuild({ channels, classifications: {
    tempvoice: { owner: 'MANAGED_RUNTIME', lifecycle: 'temporary', purpose: 'runtime_voice' },
    ticket: { owner: 'MANAGED_RUNTIME', lifecycle: 'runtime', purpose: 'ticket' }
  } });
  const adapter = createDiscordGovernancePlanExecutionAdapter(fixture.options);
  const gateway = createDiscordGuildStructureMutationGateway(fixture.options);
  const rolesByKey = await adapter.readRolesByKey({ guildId });
  const canonicalCreates = compile([], [], rolesByKey).operations.filter(op => op.type.startsWith('CREATE_'));
  assert.equal(canonicalCreates.length, 59);
  for (const operation of canonicalCreates) {
    const channel = fixture.guild.channels.cache.get(resourceId(operation.canonicalTargetKey));
    const rows = await gateway.resolvePermissionSummary({ guildId, permission: operation.permission });
    channel.permissionOverwrites = fakeChannel({ rows }).permissionOverwrites;
  }
  const before = await adapter.readInventory({ guildId });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-full-workflow-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const decisionStore = createJsonGovernanceReviewDecisionStore({ filePath: path.join(directory, 'decisions.json') });
  const planStore = createJsonGovernanceApprovedPlanStore({ filePath: path.join(directory, 'plans.json') });
  const transactionStore = createJsonGovernanceExecutionTransactionStore({ filePath: path.join(directory, 'transactions.json') });
  const resolveGuild = fixture.options.resolveGuild;
  const classifyResource = fixture.options.classifyResource;
  const service = createServerGovernanceExecutionSafetyFeature({ resolveGuild, mutationGateway: adapter, planStore, decisionStore,
    transactionStore, configuration: { executionEnabled: true } }).serverGovernanceExecutionSafety;
  const workflow = createGovernanceWorkflow({ resolveGuild, transactions: transactionStore,
    createPlans: () => createServerGovernanceApprovedPlanFeature({ resolveGuild, classifyResource, decisionStore, planStore, transactionStore }),
    createReview: () => createServerGovernanceReviewFeature({ resolveGuild, classifyResource, decisionStore, transactionStore }) });
  const app = createDashboardApp({ db: createDashboardSessionStore(directory, 'b'.repeat(32)), discord: {
    getManageableGuilds: async () => [{ id: guildId }]
  }, governanceWorkflow: workflow, governanceExecution: service, canExecuteGovernanceWrites: () => true,
  fetch: async url => Response.json(url.endsWith('/oauth2/token') ? { access_token: 'fixture-access', expires_in: 3600 } : { id: ownerId }) });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (route, options = {}) => fetch(`http://127.0.0.1:${server.address().port}${route}`, { redirect: 'manual', ...options });
  const login = await request('/auth/discord');
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  const loggedIn = await request(`/auth/discord/callback?code=test&state=${state}`, { headers: { cookie: login.headers.getSetCookie()[0].split(';')[0] } });
  assert.equal(loggedIn.status, 302);
  const headers = { cookie: loggedIn.headers.getSetCookie().find(value => value.startsWith('dcos_session=')).split(';')[0],
    origin: new URL(process.env.DASHBOARD_WEB_URL || 'http://localhost:3000').origin, 'content-type': 'application/json' };
  const post = async (suffix, body, status = 200) => {
    const response = await request(`/api/guilds/${guildId}/governance-${suffix}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const dto = await response.json();
    assert.equal(response.status, status, JSON.stringify(dto));
    return dto;
  };
  const act = (action, input = {}) => post('workflow', { action, ...input });
  const inspected = await act('inspect');
  assert.ok(inspected.preview.reviewManifest.entries.some(row => row.resourceId === unknownId && row.decisionState === 'UNDECIDED'));
  assert.equal((await act('compile')).plan.status, 'BLOCKED');
  await act('decide', { resourceId: unknownId, decision: 'KEEP' });
  const { plan } = await act('compile');
  assert.equal(plan.status, 'READY_FOR_EXECUTION_REVIEW', plan.blockedReasons.join(', '));
  assert.deepEqual(plan.operations.map(op => op.type), ['REORDER_CHANNELS']);
  const [ordering] = plan.operations;
  assert.ok(ordering.ordering.groups.some(group => group.type === 'category'));
  assert.ok(ordering.ordering.groups.some(group => group.parentKey === 'category:entry'));
  const binding = { planFingerprint: plan.planFingerprint };
  assert.equal((await act('verify', binding)).verification.status, 'VALID');
  const { simulation } = await act('dry-run', binding);
  assert.equal(simulation.status, 'VALID');
  assert.equal(simulation.planFingerprint, plan.planFingerprint);
  assert.deepEqual(simulation.operations, plan.operations);
  assert.equal(simulation.writes, 0);
  assert.deepEqual(fixture.writes, []);
  const approval = await act('approval', binding);
  const executionInput = { ...binding, confirmation: approval.confirmation, approvalProof: approval.approvalProof };
  const execution = await post('execution', executionInput);
  assert.equal(execution.status, 'SUCCEEDED');
  const { receipt } = await act('receipt', { transactionId: execution.transactionId });
  assert.equal(receipt.status, 'SUCCEEDED');
  assert.equal(receipt.operationResults[0].state, 'SUCCEEDED');
  assert.equal((await post('execution', executionInput, 409)).code, 'PLAN_ALREADY_EXECUTED');
  let reply;
  await createServerGovernanceExecuteCommand({ createFeature: () => ({ serverGovernanceExecutionSafety: service }) }).execute({
    guildId, user: { id: ownerId }, client: { guilds: { fetch: async () => fixture.guild } },
    options: { getString: name => name === 'confirmation' ? approval.confirmation : null },
    deferReply: async () => {}, editReply: async value => { reply = value; }
  });
  assert.match(reply, /PLAN_ALREADY_EXECUTED/);
  const reconciliation = await act('reconcile');
  assert.equal(reconciliation.reconciliationPlan.status, 'NO_CHANGES');
  assert.equal(fixture.writes.length, 1);
  assert.equal(transactionStore.listTransactions({ guildId })[0].pendingWrite, null);
  const after = await adapter.readInventory({ guildId });
  assert.equal(after.filter(row => row.owner === 'MANAGED_CANONICAL' && row.type === 'category').length, 16);
  assert.equal(after.filter(row => row.owner === 'MANAGED_CANONICAL' && row.type !== 'category').length, 43);
  assert.equal(after.filter(row => row.type === 'category' && row.canonicalKey?.startsWith('category:game:')).length, 10);
  assertNoRemovalOrArchive(preview(after));
  for (const group of ordering.ordering.groups) {
    const ids = new Set(group.members.map(row => row.id));
    assert.deepEqual(after.filter(row => ids.has(row.id)).sort(compareChannelPositions).map(row => row.id), [...ids]);
  }
  const withoutPositions = rows => rows.map(({ position, ...row }) => row);
  assert.deepEqual(withoutPositions(after), withoutPositions(before));
  for (const id of ['ticket', 'tempvoice']) assert.deepEqual(after.find(row => row.id === id), before.find(row => row.id === id));
  assert.equal(compile(after, decisionStore.listDecisions({ guildId }), rolesByKey).status, 'NO_CHANGES');
});

test('B5 resolves shared-area role access and category inheritance from compiled permissions', async t => {
  const { guild, options, roles } = fakeGuild();
  const gateway = createDiscordGuildStructureMutationGateway(options);
  const principals = options.resolveRolesByKey(guild);
  const permissionsByRole = new Map([...roles].map(([id, role]) => [id, role.permissions.bitfield]));
  const operations = compile([], [], { ...require('../fixtures/community/server-governance-production-review-snapshot').governanceFixturePrincipals(guildId, desiredState), ...principals }).operations.filter(operation => operation.type.startsWith('CREATE_') && sharedKeys.includes(operation.canonicalTargetKey));
  assert.equal(operations.length, 24);
  const policies = new Map(await Promise.all(operations.map(async operation => [operation.canonicalTargetKey, {
    operation, rows: await gateway.resolvePermissionSummary({ guildId, permission: operation.permission })
  }])));
  const visible = (key, roleKeys) => {
    const bits = effectiveGovernancePermissions({ guildId, ownerId, memberId: 'fixture-viewer',
      roleIds: roleKeys.flatMap(role => principals[role]), permissionsByRole, overwrites: policies.get(key).rows });
    return { view: Boolean(bits & flags.ViewChannel), send: Boolean(bits & flags.ViewChannel) && Boolean(bits & flags.SendMessages) };
  };
  const publicKeys = sharedKeys.filter(key => ['category:entry', 'category:support', ...sharedAreas.entry.map(child => `channel:${child}`), 'channel:ticket_open'].includes(key));
  const members = [...publicKeys, 'category:community', 'channel:general', 'category:interests'];
  const gamers = [...members, 'category:game_center', ...sharedAreas.game_center.map(key => `channel:${key}`)];
  const audiences = [[[], publicKeys], [['guest'], publicKeys], [['member'], members], [['member', 'game'], gamers],
    ...sharedAreas.interests.map(key => [['member', key], [...members, `channel:${key}`]]), [['mod'], sharedKeys], [['admin'], sharedKeys]];
  await t.test('role visibility isolates interests and admin tooling', () => {
    for (const [roles, expected] of audiences) {
      assert.deepEqual(sharedKeys.filter(key => visible(key, roles).view), sharedKeys.filter(key => expected.includes(key)), roles.join('+') || '@everyone');
    }
  });
  await t.test('public entry and ticket launcher allow posting, but public reference channels do not', () => {
    for (const key of ['welcome', 'roles', 'ticket_open']) assert.deepEqual(visible(`channel:${key}`, ['guest']), { view: true, send: true }, key);
    for (const key of ['rules', 'announcements', 'guide']) assert.deepEqual(visible(`channel:${key}`, ['guest']), { view: true, send: false }, key);
  });
  await t.test('game database remains read-only even with guild-wide send permission', () => {
    assert.deepEqual(visible('channel:game_database', ['member', 'game']), { view: true, send: false });
  });

  const overrideKeys = new Set(['rules', 'announcements', 'guide', 'game_database', ...sharedAreas.interests]);
  const parents = operations.filter(({ expectedSnapshot }) => expectedSnapshot.type === 'category').map(operation => {
    const key = operation.canonicalTargetKey;
    return fakeChannel({ id: resourceId(key), name: operation.expectedSnapshot.name, type: ChannelType.GuildCategory, rows: policies.get(key).rows });
  });
  const adapter = createDiscordGovernancePlanExecutionAdapter(fakeGuild({ channels: parents }).options);
  for (const key of sharedKeys.filter(key => key.startsWith('channel:'))) {
    await t.test(`${key} resolves its intended sync or override before dispatch`, async () => {
      const { operation, rows } = policies.get(key);
      const inherit = !overrideKeys.has(key.slice('channel:'.length));
      const expected = await adapter.resolveExpectedState({ guildId, operation });
      assert.equal(operation.permission.inheritCategory, inherit);
      assert.equal(Boolean(expected.permissionsSynced), inherit);
      assert.equal(expected.parentId, resourceId(operation.expectedSnapshot.parentCanonicalKey));
      assert.deepEqual(expected.permissionSummary, rows);
    });
  }
});

test('B2 saved-plan dry run rejects a category overwrite change using the executor permission preconditions', async () => {
  const fixture = fakeGuild({ channels: canonicalChannels() });
  const adapter = createDiscordGovernancePlanExecutionAdapter(fixture.options);
  const freshRolesByKey = await adapter.readRolesByKey({ guildId });
  const freshInventory = await adapter.readInventory({ guildId });
  const category = freshInventory.find(resource => resource.canonicalKey === 'category:community');
  const { expectedSnapshot, permission } = compile([], [], freshRolesByKey).operations.find(operation =>
    operation.type === 'CREATE_CATEGORY' && operation.canonicalTargetKey === category.canonicalKey);
  const operation = createApprovedOperation({ operationId: 'category-overwrite', type: 'UPDATE_PERMISSIONS',
    resourceId: category.id, canonicalTargetKey: category.canonicalKey, currentSnapshot: category, expectedSnapshot, permission });
  const plan = createApprovedGovernancePlan({ guildId, inventoryFingerprint: inventoryFingerprint(freshInventory),
    desiredStateFingerprint: desiredStateFingerprint(desiredState), decisionSetFingerprint: decisionSetFingerprint([]), operations: [operation] });
  const result = await dryRunWithExecutionPreconditions({ guildId, planRecord: { plan, storageStatus: 'ACTIVE' },
    freshInventory, freshRolesByKey, currentDesiredState: desiredState, currentDecisions: [] }, adapter.resolveExpectedState);
  assert.equal(result.planFingerprint, plan.planFingerprint);
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(result.blockers, ['GOVERNANCE_CATEGORY_MAINTENANCE_REQUIRED:category-overwrite']);
  assert.equal(result.writes, 0);
  assert.deepEqual(await adapter.readInventory({ guildId }), freshInventory);
});

test('B5 keeps ticket instances, TempVoice and system channels; unknown and user-managed extras require review', async () => {
  const extras = [
    fakeChannel({ id: 'ticket', name: 'ticket-104', type: ChannelType.GuildText, parentId: resourceId('category:support') }),
    fakeChannel({ id: 'tempvoice', name: 'temporary party', type: ChannelType.GuildVoice, parentId: resourceId('category:community') }),
    fakeChannel({ id: 'system', name: 'platform updates', type: ChannelType.GuildText }),
    fakeChannel({ id: 'unknown-category', name: 'Club', type: ChannelType.GuildCategory }),
    fakeChannel({ id: 'unknown-child', name: 'Club chat', type: ChannelType.GuildText, parentId: 'unknown-category' }),
    fakeChannel({ id: 'user-managed', name: 'Member projects', type: ChannelType.GuildText, parentId: resourceId('category:interests') })
  ];
  const inventory = await fakeGuild({ channels: [...canonicalChannels(), ...extras], classifications: {
    ticket: { owner: 'MANAGED_RUNTIME', lifecycle: 'runtime', purpose: 'ticket' },
    tempvoice: { owner: 'MANAGED_RUNTIME', lifecycle: 'temporary', purpose: 'runtime_voice' },
    system: { owner: 'SYSTEM_PROTECTED' }, 'user-managed': { owner: 'USER_MANAGED' }
  } }).inventory();
  const result = preview(inventory);
  assertNoRemovalOrArchive(result);
  assert.deepEqual(result.plan.actions.filter(action => action.reason === 'protected_runtime_or_ticket').map(action => [action.resourceId, action.action]),
    [['ticket', 'KEEP'], ['tempvoice', 'KEEP'], ['system', 'KEEP']]);
  assert.deepEqual(result.reviewManifest.entries.map(entry => [entry.resourceId, entry.ownership, entry.decisionState]), [
    ['unknown-category', 'UNKNOWN', 'UNDECIDED'], ['unknown-child', 'UNKNOWN', 'UNDECIDED'], ['user-managed', 'USER_MANAGED', 'UNDECIDED']
  ]);
  const blocked = compile(inventory);
  assert.equal(blocked.status, 'BLOCKED');
  assert.deepEqual(blocked.operations, []);
  const byId = new Map(inventory.map(resource => [resource.id, resource]));
  const ignore = result.reviewManifest.entries.map(entry => decision(byId.get(entry.resourceId), 'IGNORE_GOVERNANCE'));
  assert.equal(compile(inventory, ignore).status, 'NO_CHANGES');
  const attemptedDeletes = ['ticket', 'tempvoice', 'system'].map(id => decision(byId.get(id), 'DELETE'));
  const protectedPlan = compile(inventory, [...ignore, ...attemptedDeletes]);
  assert.equal(protectedPlan.status, 'BLOCKED');
  assert.deepEqual(protectedPlan.operations, []);
  for (const { resourceId } of attemptedDeletes) assert.ok(protectedPlan.blockedReasons.includes(`PROTECTED_DESTRUCTIVE_TARGET:${resourceId}`));
});

test('B5 does not automatically delete an unowned category with a known legacy name', async () => {
  const inventory = await fakeGuild({ channels: canonicalChannels() }).inventory();
  const legacyName = desiredState.resources.find(resource => resource.key === 'category:community').legacyNames[0];
  // The compiler also accepts inventory that has not been canonicalized by name.
  const unknown = { id: 'unknown-legacy-name', name: legacyName, type: 'category', parentId: null,
    parentCanonicalKey: null, canonicalKey: null, owner: 'UNKNOWN', lifecycle: 'unknown', permissionSummary: [] };
  const withUnknown = [...inventory, unknown];
  const plan = compile(withUnknown);
  assert.deepEqual({
    previewDeletes: preview(withUnknown).plan.actions.filter(action => /DELETE|ARCHIVE/.test(action.action)).map(({ action, resourceId }) => [action, resourceId]),
    compiledDeletes: plan.operations.filter(operation => operation.destructive || /DELETE|ARCHIVE/.test(operation.type)).map(({ type, resourceId }) => [type, resourceId])
  },
  { previewDeletes: [['REVIEW_DELETE', unknown.id]], compiledDeletes: [] }, 'A legacy name alone allows review, not automatic removal');
});

test('B5 preserves a protected channel even when its name matches a canonical channel', async () => {
  const channels = canonicalChannels();
  const general = channels.find(channel => channel.id === resourceId('channel:general'));
  const protectedChannel = fakeChannel({ id: 'protected-general', name: general.name, parentId: general.parentId, type: general.type });
  const inventory = await fakeGuild({ channels: [...channels.filter(channel => channel !== general), protectedChannel],
    classifications: { [protectedChannel.id]: { owner: 'SYSTEM_PROTECTED' } } }).inventory();
  const current = inventory.find(resource => resource.id === protectedChannel.id);
  const actions = preview(inventory).plan.actions.filter(action => action.resourceId === protectedChannel.id);
  const plan = compile(inventory, [decision(current, 'DELETE')]);
  assert.deepEqual({
    owner: current.owner,
    actions: actions.map(({ action, reason }) => [action, reason]),
    hasDeleteBlocker: plan.blockedReasons.includes(`PROTECTED_DESTRUCTIVE_TARGET:${protectedChannel.id}`)
  }, {
    owner: 'SYSTEM_PROTECTED', actions: [['KEEP', 'protected_runtime_or_ticket']], hasDeleteBlocker: true
  }, 'Name-based recognition must not erase system protection');
});

test('a previously approved DELETE no longer compiles after Discord assigns a system channel', async () => {
  const retired = fakeChannel({ id: 'retired', name: 'Retired', type: ChannelType.GuildText, position: 100 });
  const fixture = fakeGuild({ channels: [...canonicalChannels(), retired], classifications: {
    [retired.id]: { owner: 'MANAGED_CANONICAL', lifecycle: 'deprecated' }
  } });
  const before = await fixture.inventory();
  const approvedDelete = decision(before.find(row => row.id === retired.id), 'DELETE');
  assert.ok(compile(before, [approvedDelete]).operations.some(row => row.type === 'DELETE_CHANNEL' && row.resourceId === retired.id));
  fixture.guild.systemChannelId = retired.id;
  const after = await fixture.inventory();
  assert.equal(after.find(row => row.id === retired.id).owner, 'SYSTEM_PROTECTED');
  const protectedPlan = compile(after, [approvedDelete]);
  assert.ok(protectedPlan.blockedReasons.includes(`PROTECTED_DESTRUCTIVE_TARGET:${retired.id}`));
  assert.deepEqual(protectedPlan.operations, []);
});
