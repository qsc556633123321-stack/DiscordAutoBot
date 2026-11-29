const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits, OverwriteType } = require('discord.js');
const { createDiscordGovernancePlanExecutionAdapter } = require('../../../src/infrastructure/discord/discordGovernancePlanExecutionAdapter');
const { effectiveGovernancePermissions, canViewGovernanceChannel } = require('../../../src/infrastructure/discord/discordGovernanceEffectivePermissions');
const { createExecuteApprovedGovernancePlanUseCase } = require('../../../src/application/community/executeApprovedGovernancePlanUseCase');
const { createApprovedGovernancePlan, createApprovedOperation, inventoryFingerprint, desiredStateFingerprint, decisionSetFingerprint } = require('../../../src/domain/community/serverGovernanceApprovedPlan');
const { requiredConfirmation } = require('../../../src/domain/community/governanceExecutionTransaction');

async function verifyStateTransitions() {
  const view = PermissionFlagsBits.ViewChannel;
  const denyEveryone = { id: 'guild', type: OverwriteType.Role, allow: '0', deny: String(view) };
  const allowMember = { id: 'member', type: OverwriteType.Role, allow: String(view), deny: '0' };
  const sealed = [denyEveryone], privateRows = [denyEveryone, allowMember];
  const base = new Map([['guild', view], ['member', 0n]]);
  const channels = new Map(), observations = [];
  const key = rows => rows.map(row => JSON.stringify(row)).sort().join();
  const guestCanView = rows => canViewGovernanceChannel(effectiveGovernancePermissions({
    guildId: 'guild', ownerId: 'owner', memberId: 'guest', roleIds: [], permissionsByRole: base, overwrites: rows
  }));
  function snapshot(action) {
    const state = [...channels.values()].map(channel => ({ id: channel.id, name: channel.name, parentId: channel.parentId, canView: guestCanView(channel.rows) }));
    observations.push({ action, state });
  }
  function channel(id, type, parentId, rows) {
    const item = { id, name: id, type, parentId, rows };
    const apply = next => {
      item.rows = structuredClone(next);
      item.permissionOverwrites.cache = new Map(next.map(row => [row.id, { ...row, allow: { bitfield: BigInt(row.allow) }, deny: { bitfield: BigInt(row.deny) } }]));
    };
    item.permissionOverwrites = { async set(next) {
      const synced = type === ChannelType.GuildCategory ? [...channels.values()].filter(child => child.parentId === id && key(child.rows) === key(item.rows)) : [];
      apply(next);
      for (const child of synced) child.apply(next);
      snapshot('overwrites');
    } };
    item.apply = apply;
    item.edit = async ({ parent, permissionOverwrites, lockPermissions }) => {
      item.parentId = parent;
      apply(lockPermissions ? channels.get(parent).rows : permissionOverwrites);
      snapshot('move');
    };
    item.setName = async name => { item.name = name; snapshot('rename'); };
    apply(rows);
    channels.set(id, item);
    return item;
  }
  const guild = { channels: { cache: channels, fetch: async () => new Map(channels), async create(options) {
    const created = channel('created', options.type, options.parent, options.permissionOverwrites ?? channels.get(options.parent).rows);
    snapshot('create');
    return created;
  } } };
  const parent = channel('private-parent', ChannelType.GuildCategory, null, privateRows);
  const nextParent = channel('other-parent', ChannelType.GuildCategory, null, sealed);
  const synced = channel('unknown-synced', ChannelType.GuildText, parent.id, privateRows);
  const unsynced = channel('unknown-unsynced', ChannelType.GuildText, parent.id, sealed);
  guild.roles = { fetch: async () => new Map([['guild', { id: 'guild', permissions: { bitfield: view } }], ['member', { id: 'member', permissions: { bitfield: 0n } }], ['bot', { id: 'bot', permissions: { bitfield: PermissionFlagsBits.Administrator } }]]) };
  guild.members = { fetchMe: async () => ({ id: 'bot-user', roles: { cache: new Map([['bot', {}]]) } }) };
  const adapter = createDiscordGovernancePlanExecutionAdapter({
    resolveGuild: async () => guild,
    classifyResource: item => ({ canonicalKey: item.id, parentCanonicalKey: item.parentId }),
    resolveRolesByKey: () => ({ everyone: 'guild', member: 'member' })
  });
  const permission = { overwrites: [] };
  const operation = { expectedSnapshot: { type: 'text', name: 'Private chat' }, permission };
  const privateTarget = { type: 'text', parentId: parent.id, parentCanonicalKey: parent.id, permissionSummary: privateRows };
  await adapter.createChannel({ guildId: 'guild', operation, verifiedTarget: privateTarget });
  await adapter.moveResource({ guildId: 'guild', resourceId: 'created', operation, verifiedTarget: { ...privateTarget, parentId: nextParent.id } });
  await adapter.renameResource({ guildId: 'guild', resourceId: 'created', operation });
  await adapter.updatePermissions({ guildId: 'guild', resourceId: 'created', operation, verifiedTarget: { permissionSummary: sealed } });
  await adapter.moveResource({ guildId: 'guild', resourceId: 'created', operation, verifiedTarget: privateTarget });
  const categoryOperation = { ...operation, expectedSnapshot: { type: 'category' } };
  await assert.rejects(adapter.updatePermissions({ guildId: 'guild', resourceId: parent.id, operation: categoryOperation, verifiedTarget: { permissionSummary: [] } }), /affect synced children/);
  assert.equal(observations.length, 5);
  assert.deepEqual(synced.rows, privateRows);
  assert.deepEqual(unsynced.rows, sealed);
  for (const { action, state } of observations) assert.ok(state.every(item => !item.canView), action);

  const moving = channels.get('created');
  const applyMove = moving.edit;
  moving.edit = async options => { await applyMove(options); throw Object.assign(new Error('response lost'), { code: 'ETIMEDOUT' }); };
  await assert.rejects(adapter.moveResource({ guildId: 'guild', resourceId: 'created', operation, verifiedTarget: { ...privateTarget, parentId: nextParent.id } }), /response lost/);
  assert.equal(moving.parentId, nextParent.id);
  assert.ok(observations.at(-1).state.every(item => !item.canView));

  const desired = { resources: [] };
  const original = await adapter.readResourceState({ guildId: 'guild', resourceId: 'created' });
  const rename = moving.setName;
  for (const fault of ['none', 'before-dispatch', 'after-write', 'before-compensation']) {
    moving.name = original.name;
    moving.setName = async name => {
      if (name === 'rejected') throw Object.assign(new Error('known rejection'), { writeNotApplied: true });
      await rename(name);
      if (name === 'forward' && fault === 'after-write') moving.name = 'outside-editor';
    };
    const operations = [['a', 'forward'], ['b', 'rejected']].map(([operationId, name]) =>
      createApprovedOperation({ operationId, type: 'RENAME_RESOURCE', resourceId: moving.id, currentSnapshot: original, expectedSnapshot: { ...original, name } }));
    const plan = createApprovedGovernancePlan({ guildId: 'guild', compiledBy: 'admin', compiledAt: '2026-11-28T00:00:00Z',
      inventoryFingerprint: inventoryFingerprint(await adapter.readInventory({ guildId: 'guild' })), decisionSetFingerprint: decisionSetFingerprint([]), desiredStateFingerprint: desiredStateFingerprint(desired), operations });
    let journal;
    const transactionStore = { findSucceededPlan: () => null, findActiveTransaction: () => null, acquireLock: () => true, releaseLock: () => true, recoverInterrupted: () => 0, recordAudit() {},
      createTransaction: ({ transaction }) => { journal = transaction; },
      updateTransaction({ patch }) {
        Object.assign(journal, patch);
        if ((fault === 'before-dispatch' && patch.pendingWrite?.phase === 'DISPATCHED') ||
            (fault === 'before-compensation' && patch.pendingWrite?.phase === 'ROLLBACK_DISPATCHED')) moving.name = 'outside-editor';
      }
    };
    const first = observations.length;
    const receipt = await createExecuteApprovedGovernancePlanUseCase({ mutationGateway: adapter, transactionStore, executionEnabled: true }).execute({
      guildId: 'guild', actorId: 'admin', planRecord: { plan, storageStatus: 'ACTIVE' }, freshDesiredState: desired, freshDecisions: [],
      confirmation: requiredConfirmation({ guildId: 'guild', actorId: 'admin', planFingerprint: plan.planFingerprint })
    });
    const writes = observations.slice(first);
    assert.ok(writes.every(({ state }) => state.every(item => !item.canView)), fault);
    assert.equal(moving.name, fault === 'none' ? original.name : 'outside-editor', fault);
    assert.equal(receipt.status, { none: 'ROLLED_BACK', 'before-dispatch': 'INTERRUPTED_REQUIRES_REVIEW', 'after-write': 'INTERRUPTED_REQUIRES_REVIEW', 'before-compensation': 'PARTIAL_ROLLBACK' }[fault], fault);
    assert.equal(writes.length, { none: 2, 'before-dispatch': 0, 'after-write': 1, 'before-compensation': 1 }[fault], fault);
  }
  moving.setName = rename;
  moving.edit = applyMove;

  for (const type of ['MOVE_RESOURCE', 'UPDATE_PERMISSIONS']) {
    for (const fault of ['none', 'before-compensation', 'uncertain', 'readback']) {
      moving.parentId = nextParent.id;
      moving.name = original.name;
      moving.apply(privateRows);
      const before = await adapter.readResourceState({ guildId: 'guild', resourceId: moving.id });
      const baseline = await adapter.readInventory({ guildId: 'guild' });
      const permission = { overwrites: [
        { roleKey: 'everyone', allow: [], deny: ['ViewChannel'] },
        { roleKey: 'member', allow: ['ViewChannel', ...(type === 'UPDATE_PERMISSIONS' ? ['SendMessages'] : [])], deny: [] }
      ], principalBindings: [{ roleKey: 'everyone', id: 'guild', type: 'role' }, { roleKey: 'member', id: 'member', type: 'role' }] };
      const changed = type === 'MOVE_RESOURCE' ? { parentId: parent.id, parentCanonicalKey: parent.id } : {};
      const targetSnapshot = { ...before, ...changed };
      delete targetSnapshot.permissionsSynced;
      const operations = [
        createApprovedOperation({ operationId: 'a', type, resourceId: moving.id, currentSnapshot: before, expectedSnapshot: targetSnapshot, permission }),
        createApprovedOperation({ operationId: 'b', type: 'RENAME_RESOURCE', resourceId: moving.id, currentSnapshot: before, expectedSnapshot: { ...before, name: 'rejected' } })
      ];
      const plan = createApprovedGovernancePlan({ guildId: 'guild', compiledBy: 'admin', compiledAt: '2026-11-28T00:00:00Z', inventoryFingerprint: inventoryFingerprint(baseline),
        decisionSetFingerprint: decisionSetFingerprint([]), desiredStateFingerprint: desiredStateFingerprint(desired), operations });
      let journal, failRead = false;
      const fetch = guild.channels.fetch, set = moving.permissionOverwrites.set;
      guild.channels.fetch = async () => { if (failRead) throw new Error('read-back unavailable'); return fetch(); };
      moving.setName = async () => { throw Object.assign(new Error('known rejection'), { writeNotApplied: true }); };
      moving.edit = async options => { await applyMove(options); if (fault === 'uncertain') throw new Error('move reply lost'); };
      moving.permissionOverwrites.set = async rows => { await set(rows); if (fault === 'uncertain') throw new Error('overwrite reply lost'); };
      const transactionStore = { findSucceededPlan: () => null, findActiveTransaction: () => null, acquireLock: () => true, releaseLock: () => true, recoverInterrupted: () => 0, recordAudit() {},
        createTransaction: ({ transaction }) => { journal = transaction; },
        updateTransaction({ patch }) {
          Object.assign(journal, patch);
          if (fault === 'before-compensation' && patch.pendingWrite?.phase === 'ROLLBACK_DISPATCHED') moving.name = 'outside-editor';
          if (fault === 'readback' && patch.pendingWrite?.phase === 'AWAITING_VERIFICATION') failRead = true;
        }
      };
      const first = observations.length;
      const receipt = await createExecuteApprovedGovernancePlanUseCase({ mutationGateway: adapter, transactionStore, executionEnabled: true }).execute({
        guildId: 'guild', actorId: 'admin', planRecord: { plan, storageStatus: 'ACTIVE' }, freshDesiredState: desired, freshDecisions: [],
        confirmation: requiredConfirmation({ guildId: 'guild', actorId: 'admin', planFingerprint: plan.planFingerprint })
      });
      guild.channels.fetch = fetch;
      moving.permissionOverwrites.set = set;
      const writes = observations.slice(first);
      assert.ok(writes.every(({ state }) => state.every(item => !item.canView)), type + ':' + fault);
      assert.equal(receipt.status, { none: 'ROLLED_BACK', 'before-compensation': 'PARTIAL_ROLLBACK', uncertain: 'INTERRUPTED_REQUIRES_REVIEW', readback: 'INTERRUPTED_REQUIRES_REVIEW' }[fault], type + ':' + fault);
      assert.equal(writes.length, fault === 'none' ? 2 : 1, type + ':' + fault);
      if (fault === 'none') assert.deepEqual(await adapter.readResourceState({ guildId: 'guild', resourceId: moving.id }), before);
    }
  }
  moving.setName = rename;
  moving.edit = applyMove;

  // The fake must actually expose synced children if the guard is bypassed.
  await parent.permissionOverwrites.set([]);
  assert.equal(guestCanView(synced.rows), true);
  assert.equal(guestCanView(unsynced.rows), false);
}

async function main() {
  const parent = { id: 'parent', name: 'Private', type: ChannelType.GuildCategory, permissionOverwrites: { cache: new Map() } };
  const calls = [];
  const target = { id: 'target', name: 'Private chat', type: ChannelType.GuildText, parentId: 'parent',
    edit: async options => calls.push(['edit', options]), setName: async name => calls.push(['rename', name]) };
  const staleCache = new Map([[target.id, target]]);
  const guild = { ownerId: 'account', channels: { cache: staleCache, fetch: async () => new Map([[parent.id, parent]]) } };
  guild.channels.create = async options => { calls.push(['create', options]); return { id: 'created' }; };
  let botPermissions = PermissionFlagsBits.Administrator;
  guild.roles = { fetch: async () => new Map([
    ['guild', { id: 'guild', permissions: { bitfield: 0n } }],
    ['bot', { id: 'bot', permissions: { bitfield: botPermissions } }]
  ]) };
  guild.members = { fetchMe: async () => ({ id: 'bot-user', roles: { cache: new Map([['bot', {}]]) } }) };
  const adapter = createDiscordGovernancePlanExecutionAdapter({
    resolveGuild: async () => guild,
    classifyResource: channel => channel.id === 'parent' ? { canonicalKey: 'private-category' } : {},
    resolveRolesByKey: () => ({ everyone: 'guild', owner: 'account' })
  });
  const permission = { overwrites: [{ roleKey: 'everyone', allow: [], deny: ['ViewChannel'] }, { roleKey: 'owner', allow: ['ViewChannel'], deny: [] }] };
  const expected = await adapter.resolveExpectedState({ guildId: 'guild', operation: { expectedSnapshot: { parentCanonicalKey: 'private-category' }, permission } });
  assert.equal(expected.parentId, parent.id);
  assert.deepEqual(expected.permissionSummary, [
    { id: 'guild', type: OverwriteType.Role, allow: '0', deny: PermissionFlagsBits.ViewChannel.toString() },
    { id: 'account', type: OverwriteType.Member, allow: PermissionFlagsBits.ViewChannel.toString(), deny: '0' }
  ]);
  await assert.rejects(adapter.resolveExpectedState({
    guildId: 'guild', operation: { expectedSnapshot: { parentCanonicalKey: 'private-category' }, permission },
    before: { permissionSummary: expected.permissionSummary.slice(0, 1) }
  }), /cannot expand existing private visibility/);
  const operation = { expectedSnapshot: { type: 'text', name: 'Private chat', parentCanonicalKey: 'private-category' }, permission };
  await adapter.createChannel({ guildId: 'guild', operation, verifiedTarget: expected });
  await adapter.moveResource({ guildId: 'guild', resourceId: target.id, operation, verifiedTarget: expected });
  await adapter.renameResource({ guildId: 'guild', resourceId: target.id, operation });
  assert.deepEqual(calls.map(([kind]) => kind), ['create', 'edit', 'rename']);
  for (const [, payload] of calls.slice(0, 2)) {
    assert.equal(payload.parent, parent.id);
    assert.deepEqual(payload.permissionOverwrites, expected.permissionSummary);
  }
  assert.equal(calls[1][1].lockPermissions, false);
  assert.equal(calls[2][1], 'Private chat');
  await assert.rejects(adapter.resolveExpectedState({ guildId: 'guild', operation: { ...operation, permission: { ...permission, inheritCategory: true } } }), /inheritance conflicts/);
  for (const row of expected.permissionSummary) parent.permissionOverwrites.cache.set(row.id, { ...row, allow: { bitfield: BigInt(row.allow) }, deny: { bitfield: BigInt(row.deny) } });
  const inherited = await adapter.resolveExpectedState({ guildId: 'guild', operation: { ...operation, permission: { ...permission, inheritCategory: true } } });
  assert.equal(inherited.permissionsSynced, true);
  botPermissions = PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageRoles;
  await assert.rejects(adapter.resolveExpectedState({ guildId: 'guild', operation: { expectedSnapshot: { parentCanonicalKey: 'private-category' }, permission } }), /Bot without channel management access/);
  assert.equal(await adapter.readResourceState({ guildId: 'guild', resourceId: 'target' }), null);
  guild.channels.fetch = async () => new Map([[target.id, null]]);
  await assert.rejects(adapter.readResourceState({ guildId: 'guild', resourceId: 'target' }), /unreadable entry/);
  guild.channels.fetch = async () => new Map([[target.id, target]]);
  await assert.rejects(adapter.readResourceState({ guildId: 'guild', resourceId: 'target' }), /overwrite read-back unavailable/);
  guild.channels.fetch = async () => { throw new Error('Discord read unavailable'); };
  await assert.rejects(adapter.readResourceState({ guildId: 'guild', resourceId: 'target' }), /read unavailable/);
}

main().then(verifyStateTransitions).catch(error => { console.error(error); process.exitCode = 1; });
