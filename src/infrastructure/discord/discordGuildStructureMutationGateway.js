const { ChannelType, PermissionFlagsBits, PermissionsBitField, OverwriteType } = require('discord.js');
const { isDeepStrictEqual } = require('node:util');
const { effectiveGovernancePermissions, canManageGovernanceChannel } = require('./discordGovernanceEffectivePermissions');
const { assertNoCategoryPropagation, sameOverwrites } = require('./discordGovernanceOverwriteComparison');
const { channelOrderingMetadata, isSystemChannel } = require('./discordGovernanceOrderingMetadata');
function toInventoryType(channel) { return channel?.type === ChannelType.GuildCategory ? 'category' : channel?.type === ChannelType.GuildVoice ? 'voice' : 'text'; }
function toIdentityResource(channel) { return { id: channel.id, name: channel.name, type: toInventoryType(channel), parentId: channel.parentId || null }; }

function createDiscordGuildStructureMutationGateway({ resolveGuild, classifyResource = () => ({}), classifyInventory, roleNames = {}, resolveRolesByKey, channelOrderingPolicy } = {}) {
  if (typeof resolveGuild !== 'function') throw new TypeError('DiscordGuildStructureMutationGateway requires resolveGuild');
  async function guildFor(guildId) {
    const guild = await resolveGuild(guildId);
    if (!guild) throw Object.assign(new Error('Guild not found'), { code: 'GUILD_NOT_FOUND' });
    return guild;
  }
  function roleMap(guild, freshRoles) {
    if (typeof resolveRolesByKey === 'function') return resolveRolesByKey(guild, freshRoles);
    const byKey = {};
    for (const [key, name] of Object.entries(roleNames)) {
      const roles = freshRoles || guild.roles.cache;
      const role = key === 'everyone' ? (freshRoles?.get(guild.id) || guild.roles.everyone) : [...roles.values()].find(candidate => candidate.name === name);
      if (role) byKey[key] = role.id;
    }
    return byKey;
  }
  function channelInventory(guild, collection = guild.channels.cache, strict = false) {
    if (strict && [...collection.entries()].some(([id, channel]) => !channel || channel.id !== id)) {
      throw new Error('Governance inventory contains an unreadable entry');
    }
    const channels = [...collection.values()].filter(Boolean);
    const stableClassifications = Object.fromEntries(channels.map((channel) => [channel.id, { ...classifyResource(channel),
      ...(isSystemChannel(guild, channel.id) ? { owner: 'SYSTEM_PROTECTED' } : {}) }]));
    const resolvedClassifications = typeof classifyInventory === 'function' ? classifyInventory(channels.map(toIdentityResource), stableClassifications) || {} : {};
    return channels.map((channel) => {
      if (strict && typeof channel.permissionOverwrites?.cache?.values !== 'function') throw new Error('Governance overwrite read-back unavailable');
      const classified = { ...(stableClassifications[channel.id] || {}), ...(resolvedClassifications[channel.id] || {}) };
      return { id: channel.id, name: channel.name, type: toInventoryType(channel), ...channelOrderingMetadata(guild, channel, classified), parentId: channel.parentId || null, parentCanonicalKey: classified.parentCanonicalKey || null, canonicalKey: classified.canonicalKey || null, purpose: classified.purpose || 'unknown', owner: classified.owner || 'UNKNOWN', lifecycle: classified.lifecycle || 'unknown', accessProfile: classified.accessProfile || null, accessRoleKey: classified.accessRoleKey || null, replacementKey: classified.replacementKey || null, migrationReviewReason: classified.migrationReviewReason || null, permissionSummary: [...(channel.permissionOverwrites?.cache?.values?.() || [])].map((overwrite) => ({ id: overwrite.id, type: overwrite.type, allow: overwrite.allow?.bitfield?.toString?.() || '', deny: overwrite.deny?.bitfield?.toString?.() || '' })) };
    });
  }
  function resolveChannel(guild, resourceId) {
    const channel = guild.channels.cache.get(resourceId);
    if (!channel) throw Object.assign(new Error('Channel not found'), { code: 'CHANNEL_NOT_FOUND' });
    return channel;
  }
  function resolveParent(guild, parentKey) {
    if (!parentKey) return null;
    const channels = [...guild.channels.cache.values()];
    const stableClassifications = Object.fromEntries(channels.map((channel) => [channel.id, classifyResource(channel) || {}]));
    const resolvedClassifications = typeof classifyInventory === 'function' ? classifyInventory(channels.map(toIdentityResource), stableClassifications) || {} : {};
    const parent = channels.find((channel) => ({ ...(stableClassifications[channel.id] || {}), ...(resolvedClassifications[channel.id] || {}) }).canonicalKey === parentKey);
    if (!parent) throw Object.assign(new Error(`Parent not found: ${parentKey}`), { code: 'PARENT_NOT_FOUND' });
    return parent.id;
  }
  function overwritePayload(guild, permission, roles = roleMap(guild)) {
    return permission.overwrites.flatMap((directive) => {
      const principals = Array.isArray(roles[directive.roleKey]) ? roles[directive.roleKey] : [roles[directive.roleKey]];
      if (!principals.length || principals.some(id => !id)) throw Object.assign(new Error('Unresolved governance principal'), { code: 'ROLE_NOT_FOUND' });
      return principals.map((id) => ({ id, type: directive.roleKey === 'owner' ? OverwriteType.Member : OverwriteType.Role, allow: directive.allow, deny: directive.deny }));
    });
  }
  async function readOrderingInventory(guild) {
    const inventory = channelInventory(guild, await guild.channels.fetch(), true);
    return inventory.sort((a, b) => a.id.localeCompare(b.id)).map(row => ({ ...row, permissionSummary: row.permissionSummary.sort((a, b) => a.id.localeCompare(b.id)) }));
  }
  async function orderingGuild(guildId) {
    const guild = await guildFor(guildId);
    if (guild.id !== guildId) throw new Error('Governance ordering guild identity mismatch');
    return guild;
  }
  function orderingPrecondition(message, observed) {
    return Object.assign(new Error(message), { code: 'RESOURCE_PRECONDITION_FAILED', requiresReview: true, writeNotApplied: true, observed });
  }
  async function assertCompleteCategoryVisibility(guild) {
    const roles = await guild.roles.fetch();
    const bot = await guild.members.fetchMe({ force: true });
    const permissionsByRole = new Map([...roles.values()].map(role => [role.id, role.permissions.bitfield]));
    const bits = effectiveGovernancePermissions({ guildId: guild.id, ownerId: guild.ownerId, memberId: bot.id,
      roleIds: [...bot.roles.cache.keys()], permissionsByRole, overwrites: [] });
    if (!(bits & PermissionFlagsBits.Administrator)) throw orderingPrecondition('Cannot prove visibility of every category child');
  }
  async function assertCreateTargetAbsent(guild, target, verifiedTarget) {
    if (!verifiedTarget) return;
    const observed = channelInventory(guild, await guild.channels.fetch(), true);
    const { canonicalKey, parentId, type } = verifiedTarget;
    const parent = parentId ? observed.find(row => row.id === parentId && row.type === 'category') : null;
    if ((parentId && (!parent || parent.canonicalKey !== verifiedTarget.parentCanonicalKey || parent.owner === 'SYSTEM_PROTECTED')) ||
        (verifiedTarget.permissionsSynced && !sameOverwrites(parent?.permissionSummary, verifiedTarget.permissionSummary))) {
      throw orderingPrecondition('Create destination changed before dispatch', parent);
    }
    const appeared = observed.find(row => (canonicalKey && row.canonicalKey === canonicalKey) ||
      (row.type === type && row.parentId === parentId && row.name === target.displayName));
    if (appeared) throw orderingPrecondition('Create target already exists', appeared);
  }
  function assertDeleteTargetUnchanged(guild, channels, resourceId, verifiedBefore) {
    if (!verifiedBefore) return;
    const inventory = channelInventory(guild, channels, true);
    const observed = inventory.find(row => row.id === resourceId);
    const parent = inventory.find(row => row.id === observed?.parentId && row.type === 'category');
    const synced = Boolean(parent && sameOverwrites(parent.permissionSummary, observed?.permissionSummary));
    const keys = ['id', 'type', 'name', 'parentId', 'parentCanonicalKey', 'canonicalKey', 'owner', 'lifecycle', 'purpose', 'orderProtected'];
    if (!observed || keys.some(key => !Object.hasOwn(verifiedBefore, key) || verifiedBefore[key] !== observed[key]) ||
        verifiedBefore.permissionsSynced !== synced || !sameOverwrites(verifiedBefore.permissionSummary, observed.permissionSummary)) {
      throw orderingPrecondition('Delete target changed immediately before dispatch', observed);
    }
  }
  return Object.freeze({
    async readRolesByKey({ guildId }) {
      const guild = await guildFor(guildId);
      const roles = await guild.roles.fetch();
      return roleMap(guild, roles);
    },
    async readExecutionSnapshot({ guildId, fresh = false }) {
      const guild = await resolveGuild(guildId);
      if (!guild) return Object.freeze({ guildExists: false, permissions: {}, rolesByKey: {}, inventory: [] });
      const permissions = guild.members?.me?.permissions;
      const rolesByKey = roleMap(guild, fresh ? await guild.roles.fetch() : undefined);
      const channels = fresh ? await guild.channels.fetch() : guild.channels.cache;
      return Object.freeze({ guildExists: true, permissions: Object.freeze({ ManageChannels: Boolean(permissions?.has(PermissionFlagsBits.ManageChannels)), ManageRoles: Boolean(permissions?.has(PermissionFlagsBits.ManageRoles)), ViewChannel: Boolean(permissions?.has(PermissionFlagsBits.ViewChannel)), MoveMembers: Boolean(permissions?.has(PermissionFlagsBits.MoveMembers)) }), rolesByKey: Object.freeze(rolesByKey), inventory: Object.freeze(channelInventory(guild, channels, fresh)) });
    },
    async resolvePermissionSummary({ guildId, permission }) {
      const guild = await guildFor(guildId);
      const freshRoles = await guild.roles.fetch();
      const roles = roleMap(guild, freshRoles);
      if (permission.principalBindings) {
        const matches = permission.overwrites.every(({ roleKey }) => {
          const current = [roles[roleKey]].flat().sort();
          const bound = permission.principalBindings.filter(row => row.roleKey === roleKey).map(row => row.id).sort();
          return current.length === bound.length && current.every((id, index) => id === bound[index]);
        });
        if (!matches) throw new Error('Governance permission principal binding changed');
      }
      const rows = overwritePayload(guild, permission, roles);
      if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate governance overwrite principal');
      if (rows.some(row => row.type === OverwriteType.Role ? !freshRoles.has(row.id) : row.id !== guild.ownerId)) {
        throw new Error('Governance overwrite principal no longer belongs to the guild');
      }
      return rows.map(row => ({ id: row.id, type: row.type, allow: PermissionsBitField.resolve(row.allow).toString(), deny: PermissionsBitField.resolve(row.deny).toString() }));
    },
    async assertBotAccess({ guildId, overwrites }) {
      const guild = await guildFor(guildId);
      const roles = await guild.roles.fetch();
      const bot = await guild.members.fetchMe({ force: true });
      const permissionsByRole = new Map([...roles.values()].map(role => [role.id, role.permissions.bitfield]));
      const effective = effectiveGovernancePermissions({
        guildId, ownerId: guild.ownerId, memberId: bot.id, roleIds: [...bot.roles.cache.keys()], permissionsByRole, overwrites
      });
      if (!canManageGovernanceChannel(effective)) throw new Error('Governance operation would leave the Bot without channel management access');
    },
    async assertCategoryDeletionVisibility({ guildId }) { await assertCompleteCategoryVisibility(await guildFor(guildId)); },
    async prepareChannelOrdering({ guildId, operation, createdIds }) {
      const guild = await orderingGuild(guildId);
      const before = await readOrderingInventory(guild);
      if (!channelOrderingPolicy?.validChannelOrdering(operation.ordering)) throw orderingPrecondition('Invalid or unavailable governance ordering scope', before);
      const { canOrderChannel, projectChannelPositions } = channelOrderingPolicy;
      function hasUniqueIdentity(id, key) {
        const matches = before.filter(row => row.canonicalKey === key);
        return matches.length === 1 && matches[0].id === id;
      }
      const positionsById = new Map();
      try {
        for (const group of operation.ordering.groups) {
          const parentId = group.parentKey === null ? null : group.parentId || createdIds.get(group.parentKey);
          if (group.parentKey && (!parentId || !hasUniqueIdentity(parentId, group.parentKey) || !before.some(row => row.id === parentId && row.type === 'category'))) {
            throw new Error('Governance ordering parent changed');
          }
          const siblings = before.filter(row => row.parentId === parentId && row.orderingType === group.type);
          const ids = group.members.map(member => {
            const id = member.id || createdIds.get(member.key);
            const row = siblings.find(candidate => candidate.id === id && candidate.canonicalKey === member.key);
            if (!row || !hasUniqueIdentity(id, member.key) || !canOrderChannel(row) || row.type !== group.type) throw new Error('Governance ordering member changed, ambiguous or protected');
            return id;
          });
          for (const [id, position] of projectChannelPositions(siblings, ids)) positionsById.set(id, position);
        }
      } catch (error) { throw orderingPrecondition(error.message, before); }
      const positions = before.filter(row => positionsById.has(row.id) && positionsById.get(row.id) !== row.position).map(row => ({ channel: row.id, position: positionsById.get(row.id) }));
      const expected = before.map(row => positionsById.has(row.id) ? { ...row, position: positionsById.get(row.id) } : row);
      return { before, expected, positions };
    },
    async applyChannelOrdering({ guildId, ordering }) {
      let guild, observed;
      try {
        guild = await orderingGuild(guildId);
        observed = await readOrderingInventory(guild);
      } catch (error) {
        throw orderingPrecondition('Governance ordering inventory unavailable before dispatch');
      }
      if (!isDeepStrictEqual(observed, ordering.before)) throw orderingPrecondition('Governance ordering inventory changed before dispatch', observed);
      if (ordering.positions.length) {
        if (typeof guild.channels.setPositions !== 'function') throw orderingPrecondition('Discord channel positions are unavailable', observed);
        await guild.channels.setPositions(ordering.positions.map(({ channel, position }) => ({ channel, position })));
      }
    },
    async verifyChannelOrdering({ guildId, ordering }) {
      const observed = await readOrderingInventory(await orderingGuild(guildId));
      return { matches: isDeepStrictEqual(observed, ordering.expected), observed };
    },
    async createCategory({ guildId, target, permission = null, verifiedTarget }) { const guild = await guildFor(guildId); await assertCreateTargetAbsent(guild, target, verifiedTarget); const channel = await guild.channels.create({ name: target.displayName, type: ChannelType.GuildCategory, ...(permission ? { permissionOverwrites: verifiedTarget?.permissionSummary ?? overwritePayload(guild, permission) } : {}), reason: 'Server governance reconciliation' }); return Object.freeze({ resourceId: channel.id }); },
    async createTextChannel({ guildId, target, parentResourceId = null, permission = null, verifiedTarget }) { const guild = await guildFor(guildId); await assertCreateTargetAbsent(guild, target, verifiedTarget); const channel = await guild.channels.create({ name: target.displayName, type: ChannelType.GuildText, parent: verifiedTarget ? verifiedTarget.parentId : parentResourceId || resolveParent(guild, target.parentKey), ...(permission ? { permissionOverwrites: verifiedTarget?.permissionSummary ?? overwritePayload(guild, permission) } : {}), reason: 'Server governance reconciliation' }); return Object.freeze({ resourceId: channel.id }); },
    async createVoiceChannel({ guildId, target, parentResourceId = null, permission = null, verifiedTarget }) { const guild = await guildFor(guildId); await assertCreateTargetAbsent(guild, target, verifiedTarget); const channel = await guild.channels.create({ name: target.displayName, type: ChannelType.GuildVoice, parent: verifiedTarget ? verifiedTarget.parentId : parentResourceId || resolveParent(guild, target.parentKey), ...(permission ? { permissionOverwrites: verifiedTarget?.permissionSummary ?? overwritePayload(guild, permission) } : {}), reason: 'Server governance reconciliation' }); return Object.freeze({ resourceId: channel.id }); },
    async moveChannel({ guildId, resourceId, parentKey, parentResourceId = null, permission = null, verifiedTarget }) {
      const guild = await guildFor(guildId);
      const channel = resolveChannel(guild, resourceId);
      const parent = verifiedTarget ? verifiedTarget.parentId : parentResourceId || resolveParent(guild, parentKey);
      if (verifiedTarget && typeof verifiedTarget.permissionsSynced === 'boolean') {
        const inventory = channelInventory(guild, await guild.channels.fetch(), true);
        const category = inventory.find(item => item.type === 'category' && item.id === parent);
        const expectedSync = Boolean(category && sameOverwrites(category.permissionSummary, verifiedTarget.permissionSummary));
        if ((parent && !category) || expectedSync !== verifiedTarget.permissionsSynced) {
          throw new Error('Governance destination sync state changed');
        }
      }
      if (permission) await channel.edit({ parent, lockPermissions: false, permissionOverwrites: verifiedTarget?.permissionSummary ?? overwritePayload(guild, permission), reason: 'Server governance move' });
      else await channel.setParent(parent, { lockPermissions: false });
    },
    async renameChannel({ guildId, resourceId, name }) { const guild = await guildFor(guildId); await resolveChannel(guild, resourceId).setName(name, 'Server governance reconciliation'); },
    async applyCategoryPermissions({ guildId, resourceId, permission, verifiedTarget }) {
      const guild = await guildFor(guildId);
      if (verifiedTarget) {
        const channels = await guild.channels.fetch();
        const inventory = channelInventory(guild, channels, true);
        const category = inventory.find(item => item.id === resourceId && item.type === 'category');
        if (!category) throw new Error('Governance category unavailable');
        assertNoCategoryPropagation(inventory, resourceId, category.permissionSummary, verifiedTarget.permissionSummary);
        if (!sameOverwrites(category.permissionSummary, verifiedTarget.permissionSummary)) {
          throw new Error('Category overwrite changes require controlled manual maintenance');
        }
        return;
      }
      await resolveChannel(guild, resourceId).permissionOverwrites.set(overwritePayload(guild, permission), 'Server governance permission reconciliation');
    },
    async applyChannelPermissions({ guildId, resourceId, permission, verifiedTarget }) { const guild = await guildFor(guildId); await resolveChannel(guild, resourceId).permissionOverwrites.set(verifiedTarget?.permissionSummary ?? overwritePayload(guild, permission), 'Server governance permission reconciliation'); },
    async deleteChannel({ guildId, resourceId, verifiedBefore }) {
      const guild = await guildFor(guildId);
      const channels = await guild.channels.fetch();
      const channel = channels.get(resourceId);
      if (!channel || channel.type === ChannelType.GuildCategory || isSystemChannel(guild, resourceId)) throw orderingPrecondition('Channel deletion target changed or is protected');
      assertDeleteTargetUnchanged(guild, channels, resourceId, verifiedBefore);
      await channel.delete('Server governance safe delete');
    },
    async deleteCategory({ guildId, resourceId, verifiedBefore }) {
      const guild = await guildFor(guildId);
      await assertCompleteCategoryVisibility(guild);
      const channels = await guild.channels.fetch();
      const category = channels.get(resourceId);
      if (category?.type !== ChannelType.GuildCategory || isSystemChannel(guild, resourceId) || [...channels.values()].some(channel => channel.parentId === resourceId)) {
        throw orderingPrecondition('Category deletion target is not a proven empty, unprotected category');
      }
      assertDeleteTargetUnchanged(guild, channels, resourceId, verifiedBefore);
      await category.delete('Server governance safe delete');
    }
  });
}

module.exports = { createDiscordGuildStructureMutationGateway };
