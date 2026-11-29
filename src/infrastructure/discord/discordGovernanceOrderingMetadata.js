const { ChannelType } = require('discord.js');

function isSystemChannel(guild, channelId) {
  return [guild.afkChannelId, guild.systemChannelId, guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].includes(channelId);
}

function channelOrderingMetadata(guild, channel, classification) {
  const type = channel.type;
  const category = type === ChannelType.GuildCategory || type === 'category';
  const voice = type === ChannelType.GuildVoice || type === 'voice';
  const text = type === ChannelType.GuildText || type === 'text';
  const stage = type === ChannelType.GuildStageVoice;
  const textSibling = [ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(type);
  return {
    position: channel.rawPosition ?? (Object.hasOwn(channel, 'position') ? channel.position : null),
    orderingType: category ? 'category' : voice || stage ? 'voice' : text || textSibling ? 'text' : null,
    orderProtected: Boolean(isSystemChannel(guild, channel.id) || channel.managed || classification.runtime || !(category || voice || text))
  };
}

module.exports = { channelOrderingMetadata, isSystemChannel };
