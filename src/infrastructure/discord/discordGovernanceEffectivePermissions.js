const { PermissionFlagsBits: flags, PermissionsBitField, OverwriteType } = require('discord.js');

function effectiveGovernancePermissions({ guildId, ownerId, memberId, roleIds, permissionsByRole, overwrites }) {
  const roles = new Set(roleIds);
  let bits = BigInt(permissionsByRole.get(guildId));
  for (const id of roles) bits |= BigInt(permissionsByRole.get(id));
  if (memberId === ownerId || (bits & flags.Administrator)) return PermissionsBitField.All;
  const everyone = overwrites.find(row => row.type === OverwriteType.Role && row.id === guildId);
  const member = overwrites.find(row => row.type === OverwriteType.Member && row.id === memberId);
  const apply = (allow, deny) => { bits = (bits & ~BigInt(deny)) | BigInt(allow); };
  if (everyone) apply(everyone.allow, everyone.deny);
  let allow = 0n, deny = 0n;
  for (const row of overwrites) if (row.type === OverwriteType.Role && row.id !== guildId && roles.has(row.id)) {
    allow |= BigInt(row.allow);
    deny |= BigInt(row.deny);
  }
  apply(allow, deny);
  if (member) apply(member.allow, member.deny);
  return bits;
}

function canViewGovernanceChannel(bits) { return Boolean(bits & flags.ViewChannel); }
function canManageGovernanceChannel(bits) {
  return canViewGovernanceChannel(bits) && (bits & (flags.ManageChannels | flags.ManageRoles)) === (flags.ManageChannels | flags.ManageRoles);
}

module.exports = { effectiveGovernancePermissions, canViewGovernanceChannel, canManageGovernanceChannel };
