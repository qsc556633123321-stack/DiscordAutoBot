const assert = require('node:assert/strict');
const { PermissionFlagsBits: flags, OverwriteType } = require('discord.js');
const { effectiveGovernancePermissions, canManageGovernanceChannel, canViewGovernanceChannel } = require('../../../src/infrastructure/discord/discordGovernanceEffectivePermissions');
const { assertPrivateAudienceDoesNotExpand } = require('../../../src/infrastructure/discord/discordGovernanceOverwriteComparison');

const permissionsByRole = new Map([
  ['guild', flags.ViewChannel], ['admin', flags.Administrator], ['game', 0n],
  ['member', 0n], ['bot', flags.ManageRoles | flags.ManageChannels]
]);
const overwrites = [
  { id: 'guild', type: OverwriteType.Role, allow: 0n, deny: flags.ViewChannel },
  { id: 'member', type: OverwriteType.Role, allow: 0n, deny: flags.ViewChannel },
  { id: 'game', type: OverwriteType.Role, allow: flags.ViewChannel, deny: 0n },
  { id: 'bot-user', type: OverwriteType.Member, allow: flags.ViewChannel, deny: 0n },
  { id: 'blocked-game-user', type: OverwriteType.Member, allow: 0n, deny: flags.ViewChannel }
];
const effective = (memberId, roleIds) => effectiveGovernancePermissions({ guildId: 'guild', ownerId: 'owner', memberId, roleIds, permissionsByRole, overwrites });
assert.equal(canViewGovernanceChannel(effective('guest', [])), false);
assert.equal(canViewGovernanceChannel(effective('regular', ['member'])), false);
assert.equal(canViewGovernanceChannel(effective('player', ['game', 'member'])), true);
assert.equal(canViewGovernanceChannel(effective('blocked-game-user', ['game', 'member'])), false);
assert.equal(canViewGovernanceChannel(effective('administrator', ['admin', 'member'])), true);
assert.equal(canViewGovernanceChannel(effective('owner', [])), true);
assert.equal(canManageGovernanceChannel(effective('bot-user', ['bot'])), true);
assert.equal(canManageGovernanceChannel(effective('another-bot', ['bot'])), false);
assert.throws(() => effective('player', ['missing-role']), TypeError);
assert.throws(() => assertPrivateAudienceDoesNotExpand('guild', [], [overwrites[2]]), /cannot expand/);
assert.throws(() => assertPrivateAudienceDoesNotExpand('guild', [overwrites[4]], []), /cannot expand/);
assert.doesNotThrow(() => assertPrivateAudienceDoesNotExpand('guild', overwrites, overwrites.filter(row => row.id !== 'game')));
