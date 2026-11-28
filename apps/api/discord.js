const { createOrganizePlan } = require('../../src/systems/organizer');

const DISCORD_API = 'https://discord.com/api/v10';

function botToken() {
  if (!process.env.DISCORD_TOKEN) throw new Error('Discord bot token is not configured');
  return process.env.DISCORD_TOKEN;
}

async function discordFetch(path, { accessToken = null, method = 'GET', body = null } = {}) {
  const response = await fetch(`${DISCORD_API}${path}`, {
    method,
    headers: { Authorization: accessToken ? `Bearer ${accessToken}` : `Bot ${botToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) throw new Error(`Discord API error ${response.status}`);
  if (response.status === 204) return null;
  return response.json();
}

function canManageGuild(guild) {
  const permissions = BigInt(guild.permissions || '0');
  return (permissions & (1n << 5n)) === (1n << 5n) || (permissions & (1n << 3n)) === (1n << 3n);
}

function iconUrl(guild) { return guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128` : null; }

function serializeChannel(channel) {
  const names = { 0: 'GuildText', 2: 'GuildVoice', 4: 'GuildCategory', 5: 'GuildAnnouncement', 13: 'GuildStageVoice', 15: 'GuildForum', 16: 'GuildMedia' };
  return { id: channel.id, name: channel.name, type: names[channel.type] || String(channel.type), rawType: channel.type, parentId: channel.parent_id || null, position: channel.position ?? 0, manageable: true };
}

async function getManageableGuilds(accessToken) {
  const guilds = await discordFetch('/users/@me/guilds', { accessToken });
  return Promise.all(guilds.filter(canManageGuild).map(async (guild) => ({
    id: guild.id,
    name: guild.name,
    icon: guild.icon,
    iconUrl: iconUrl(guild),
    owner: guild.owner,
    botPresent: await discordFetch(`/guilds/${guild.id}`).then(() => true).catch(() => false)
  })));
}

async function getGuild(guildId) { return discordFetch(`/guilds/${guildId}`); }

async function getGuildChannels(guildId) {
  const list = await discordFetch(`/guilds/${guildId}/channels`);
  const categories = list.filter((channel) => channel.type === 4).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((category) => ({
    ...serializeChannel(category),
    channels: list.filter((channel) => channel.parent_id === category.id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(serializeChannel)
  }));
  const uncategorized = list.filter((channel) => !channel.parent_id && channel.type !== 4).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(serializeChannel);
  return { categories, uncategorized };
}

async function getGuildStructure(guildId) {
  const [guild, structure] = await Promise.all([getGuild(guildId), getGuildChannels(guildId)]);
  return { id: guild.id, name: guild.name, memberCount: guild.approximate_member_count ?? null, ...structure };
}

async function getGuildRoles(guildId) {
  const roles = await discordFetch(`/guilds/${guildId}/roles`);
  return roles.filter((role) => role.name !== '@everyone').sort((a, b) => b.position - a.position).map((role) => ({ id: role.id, name: role.name, color: role.color ? `#${role.color.toString(16).padStart(6, '0')}` : '#000000', position: role.position, managed: role.managed, editable: true, permissions: [] }));
}

async function assertTextChannel(guildId, channelId) {
  const channels = await discordFetch(`/guilds/${guildId}/channels`);
  const channel = channels.find((candidate) => candidate.id === channelId);
  if (!channel || ![0, 5, 15, 16].includes(channel.type)) throw new Error('Channel is not text based');
  return channel;
}

async function sendAnnouncement(guildId, channelId, { title, message }) {
  await assertTextChannel(guildId, channelId);
  return discordFetch(`/channels/${channelId}/messages`, { method: 'POST', body: { embeds: [{ color: 0x5865f2, title: title || '公告', description: message || '', timestamp: new Date().toISOString() }] } });
}

async function publishPanel(guildId, channelId, draft) {
  await assertTextChannel(guildId, channelId);
  const color = Number.parseInt(String(draft.color || '#5865F2').replace('#', ''), 16) || 0x5865f2;
  const payload = { embeds: [{ color, title: draft.title || 'Discord Community OS', description: draft.content || 'Panel content', footer: { text: draft.footer || `Panel type: ${draft.panelType || 'custom'}` }, timestamp: new Date().toISOString(), ...(draft.image ? { image: { url: draft.image } } : {}) }] };
  if (draft.messageId) {
    const existing = await discordFetch(`/channels/${channelId}/messages/${draft.messageId}`).catch(() => null);
    const bot = existing ? await discordFetch('/users/@me') : null;
    if (existing && existing.author?.id === bot?.id) return discordFetch(`/channels/${channelId}/messages/${draft.messageId}`, { method: 'PATCH', body: payload });
  }
  return discordFetch(`/channels/${channelId}/messages`, { method: 'POST', body: payload });
}

function permissionCollection(overwrites = []) {
  return new Map(overwrites.map((overwrite) => [overwrite.id, {
    id: overwrite.id,
    type: overwrite.type,
    allow: { bitfield: BigInt(overwrite.allow || '0') },
    deny: { bitfield: BigInt(overwrite.deny || '0') }
  }]));
}

async function resolveGuildSnapshot(guildId) {
  const [guild, channels, roles] = await Promise.all([
    getGuild(guildId),
    discordFetch(`/guilds/${guildId}/channels`),
    discordFetch(`/guilds/${guildId}/roles`)
  ]);
  return {
    id: guild.id,
    channels: { fetch: async () => new Map(channels.map((channel) => [channel.id, {
      id: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parent_id || null,
      rawPosition: channel.position ?? 0,
      permissionOverwrites: { cache: permissionCollection(channel.permission_overwrites || []) }
    }])) },
    roles: { fetch: async () => new Map(roles.map((role) => [role.id, { id: role.id, name: role.name, position: role.position }])) }
  };
}

async function previewAutoOrganize(guildId) {
  const [guild, channels] = await Promise.all([getGuild(guildId), discordFetch(`/guilds/${guildId}/channels`)]);
  const cache = new Map(channels.map((channel) => [channel.id, { id: channel.id, name: channel.name, type: channel.type, parentId: channel.parent_id || null }]));
  const source = [...cache.values()].find((channel) => channel.type === 0);
  const plan = createOrganizePlan({ id: guild.id, channels: { cache } }, source?.id || null, 'dashboard');
  return { moves: plan.moves.map((item, index) => ({ index: index + 1, channelName: item.channelName, currentCategoryName: item.currentCategoryName, targetCategoryName: item.targetCategoryName, score: item.score, confidence: item.confidence, reason: item.reason })), manualReview: plan.manualReview.map((item) => ({ channelName: item.channelName, currentCategoryName: item.currentCategoryName, score: item.score, confidence: item.confidence, reason: item.reason })), summary: { moveCount: plan.moves.length, manualReviewCount: plan.manualReview.length } };
}

async function getBotStatus() {
  const bot = await discordFetch('/users/@me');
  return { ready: true, tag: bot.discriminator === '0' ? bot.username : `${bot.username}#${bot.discriminator}`, id: bot.id, guilds: null, uptime: process.uptime(), permissions: ['Discord REST', 'OAuth2 Dashboard'] };
}

module.exports = { discordFetch, getBotStatus, getGuildChannels, getGuildRoles, getGuildStructure, getManageableGuilds, previewAutoOrganize, publishPanel, resolveGuildSnapshot, sendAnnouncement };
