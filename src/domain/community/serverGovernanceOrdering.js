const { ChannelOwnership, isProtectedResource } = require('./channelGovernance');

const TYPES = new Set(['category', 'text', 'voice']);
const isIdentity = value => typeof value === 'string' && value.length > 0;
const isPosition = value => Number.isSafeInteger(value) && value >= 0;

function canOrderChannel(resource) {
  return resource.owner === ChannelOwnership.MANAGED_CANONICAL && !resource.orderProtected && !isProtectedResource(resource);
}

function compareChannelPositions(left, right) {
  if (left.position !== right.position) return left.position - right.position;
  if (/^\d+$/.test(left.id) && /^\d+$/.test(right.id)) {
    const a = BigInt(left.id); const b = BigInt(right.id);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function validChannelOrdering(ordering) {
  if (!Array.isArray(ordering?.groups) || !ordering.groups.length) return false;
  const groups = new Set(); const keys = new Set(); const ids = new Set();
  for (const group of ordering.groups) {
    if (!TYPES.has(group?.type) || (group.parentKey !== null && !isIdentity(group.parentKey)) ||
        (group.parentId !== null && (!isIdentity(group.parentId) || group.parentKey === null)) ||
        (group.type === 'category' && group.parentKey !== null) || !Array.isArray(group.members) || group.members.length < 2) return false;
    const identity = JSON.stringify([group.parentKey, group.type]);
    if (groups.has(identity)) return false;
    groups.add(identity);
    for (const member of group.members) {
      if (!isIdentity(member?.key) || keys.has(member.key) || (member.id !== null && (!isIdentity(member.id) || ids.has(member.id)))) return false;
      keys.add(member.key);
      if (member.id !== null) ids.add(member.id);
    }
  }
  return true;
}

function projectChannelPositions(siblings, orderedIds) {
  if (siblings.some(row => !isPosition(row.position))) throw new Error('Governance raw channel position unavailable');
  const selected = new Set(orderedIds);
  const before = [...siblings].sort(compareChannelPositions);
  const slots = before.filter(row => selected.has(row.id));
  if (slots.length !== orderedIds.length) throw new Error('Governance ordering member missing');
  const positions = new Map(orderedIds.map((id, index) => [id, slots[index].position]));
  const after = before.map(row => ({ ...row, position: positions.get(row.id) ?? row.position })).sort(compareChannelPositions);
  let index = 0;
  // Equal raw positions use Discord's snowflake tiebreaker, which can defeat a slot swap.
  if (after.some((row, i) => selected.has(row.id) ? row.id !== orderedIds[index++] : row.id !== before[i].id)) {
    throw new Error('Governance order cannot be applied without shifting a fixed sibling or breaking a position tie');
  }
  return positions;
}

module.exports = { canOrderChannel, compareChannelPositions, isPosition, projectChannelPositions, validChannelOrdering };
