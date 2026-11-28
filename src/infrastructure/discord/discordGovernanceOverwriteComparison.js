const { OverwriteType, PermissionFlagsBits } = require('discord.js');

function deniesPublicView(guildId, rows) {
  return rows?.some(row => row.id === guildId && row.type === OverwriteType.Role &&
    (BigInt(row.deny) & PermissionFlagsBits.ViewChannel) !== 0n &&
    (BigInt(row.allow) & PermissionFlagsBits.ViewChannel) === 0n);
}

function assertPrivateAudienceDoesNotExpand(guildId, before, after) {
  if (!Array.isArray(before)) return;
  const hasView = value => (BigInt(value) & PermissionFlagsBits.ViewChannel) !== 0n;
  const matches = (left, right) => left.id === right.id && left.type === right.type;
  const addedAllow = after.some(row => hasView(row.allow) && !before.some(old => matches(row, old) && hasView(old.allow)));
  const removedDeny = before.some(row => hasView(row.deny) && !after.some(next => matches(row, next) && hasView(next.deny)));
  if (addedAllow || removedDeny || (deniesPublicView(guildId, before) && !deniesPublicView(guildId, after))) {
    throw new Error('Governance operation cannot expand existing private visibility');
  }
}

function sameOverwrites(left, right) {
  const keys = rows => rows.map(({ id, type, allow, deny }) => JSON.stringify([id, type, allow, deny])).sort();
  return Array.isArray(left) && Array.isArray(right) && JSON.stringify(keys(left)) === JSON.stringify(keys(right));
}

function assertNoCategoryPropagation(inventory, categoryId, before, after) {
  if (sameOverwrites(before, after)) return;
  if (inventory.some(child => child.parentId === categoryId && (
    sameOverwrites(child.permissionSummary, before) || sameOverwrites(child.permissionSummary, after)
  ))) {
    throw Object.assign(new Error('Category change can affect synced children'), { code: 'GOVERNANCE_CATEGORY_PROPAGATION_UNVERIFIED' });
  }
}

module.exports = { sameOverwrites, assertNoCategoryPropagation, assertPrivateAudienceDoesNotExpand };
