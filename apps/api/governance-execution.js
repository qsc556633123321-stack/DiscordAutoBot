const { createServerGovernanceExecutionSafetyFeature } = require('../../src/composition/serverGovernanceExecutionSafetyFeature');
const { getServerGovernanceConfiguration } = require('../../src/core/serverGovernanceConfiguration');

const snowflake = value => typeof value === 'string' && /^[0-9]{17,20}$/.test(value);
const overwrites = rows => rows.map(row => ({ id: row.id, type: row.type, allow: String(row.allow), deny: String(row.deny) }));

function createRestGovernanceGuildResolver(request) {
  return async function resolveGuild(guildId) {
    if (!snowflake(guildId)) throw new Error('Invalid guild identity');
    const base = '/guilds/' + guildId;
    const raw = await request(base);
    if (raw?.id !== guildId || !snowflake(raw.owner_id)) throw new Error('Discord guild unavailable');
    const guild = { id: guildId, ownerId: raw.owner_id };
    guild.roles = { cache: new Map(), async fetch() {
      const rows = await request(base + '/roles');
      const fresh = new Map(rows.map(role => [role.id, { id: role.id, name: role.name, permissions: {
        bitfield: BigInt(role.permissions), has: permission => (BigInt(role.permissions) & (permission === 'Administrator' ? 8n : BigInt(permission))) !== 0n
      } }]));
      guild.roles.cache = fresh;
      guild.roles.everyone = fresh.get(guildId);
      return fresh;
    } };
    async function member(userId) {
      if (!snowflake(userId)) throw new Error('Invalid member identity');
      const row = await request(base + '/members/' + userId);
      if (row?.user?.id !== userId) throw new Error('Discord member unavailable');
      const roles = await guild.roles.fetch();
      let bits = roles.get(guildId).permissions.bitfield;
      for (const id of row.roles) bits |= roles.get(id).permissions.bitfield;
      return { id: userId, roles: { cache: new Map(row.roles.map(id => [id, roles.get(id)])) }, permissions: { has: value => value === 'Administrator' && (bits & 8n) !== 0n } };
    }
    guild.members = { fetch: ({ user }) => member(user), fetchMe: async () => member((await request('/users/@me')).id) };
    const edit = (id, body) => request('/channels/' + id, { method: 'PATCH', body });
    function channel(row) {
      if (!snowflake(row?.id) || (row.guild_id !== undefined && row.guild_id !== guildId) || !Array.isArray(row.permission_overwrites)) throw new Error('Discord channel identity unavailable');
      return { id: row.id, name: row.name, type: row.type, parentId: row.parent_id ?? null, position: row.position,
        permissionOverwrites: {
          cache: new Map(row.permission_overwrites.map(item => [item.id, { ...item, allow: { bitfield: BigInt(item.allow) }, deny: { bitfield: BigInt(item.deny) } }])),
          set: rows => edit(row.id, { permission_overwrites: overwrites(rows) })
        },
        edit: options => edit(row.id, { parent_id: options.parent, lock_permissions: false, permission_overwrites: overwrites(options.permissionOverwrites) }),
        setParent: parent => edit(row.id, { parent_id: parent, lock_permissions: false }),
        setName: name => edit(row.id, { name }),
        delete: () => request('/channels/' + row.id, { method: 'DELETE' })
      };
    }
    guild.channels = { cache: new Map(), async fetch() {
      const rows = await request(base + '/channels');
      const current = new Map(rows.map(row => [row.id, channel(row)]));
      guild.channels.cache = current;
      return current;
    }, async create(options) {
      const created = await request(base + '/channels', { method: 'POST', body: {
        name: options.name, type: options.type, parent_id: options.parent,
        permission_overwrites: options.permissionOverwrites && overwrites(options.permissionOverwrites)
      } });
      return channel(created);
    } };
    // Mutation resolution uses this fresh guild instance's own channel map.
    await guild.channels.fetch();
    return guild;
  };
}

function createDashboardGovernanceExecution({ request, configuration = getServerGovernanceConfiguration() } = {}) {
  const enabled = configuration.governanceEnabled === true && configuration.executionEnabled === true;
  return createServerGovernanceExecutionSafetyFeature({
    resolveGuild: createRestGovernanceGuildResolver(request),
    configuration: { ...configuration, executionEnabled: enabled }
  }).serverGovernanceExecutionSafety;
}

module.exports = { createDashboardGovernanceExecution, createRestGovernanceGuildResolver, snowflake };
