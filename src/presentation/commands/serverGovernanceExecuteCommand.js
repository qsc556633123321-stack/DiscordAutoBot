const { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { createDiscordCommandGovernanceExecutionFeature } = require('../../composition/serverGovernanceExecutionSafetyFeature');

const data = new SlashCommandBuilder()
  .setName('server-governance-execute')
  .setDescription('Execute the latest approved governance plan.')
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption((option) => option.setName('confirmation').setDescription('Exact execution confirmation.').setRequired(true))
  .addStringOption((option) => option.setName('delete-confirmation').setDescription('Exact separate confirmation for irreversible deletions.'));

function receiptLabel(value) {
  return typeof value === 'string' && /^[A-Z][A-Z_0-9]{0,79}$/.test(value) ? value : null;
}

function createServerGovernanceExecuteCommand({ createFeature } = {}) {
  return {
    data,
    async execute(interaction) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const guildId = interaction.guildId;
      if (!guildId) return interaction.editReply('This command can only be used in a server.');
      const actorId = interaction.user.id;

      let guild;
      let authorized;
      try {
        guild = await interaction.client.guilds.fetch({ guild: guildId, force: true });
        if (!guild || guild.id !== guildId || !guild.ownerId) throw new Error('Guild unavailable');
        const member = await guild.members.fetch({ user: actorId, force: true, cache: false });
        if (member?.id !== actorId) throw new Error('Member unavailable');
        authorized = guild.ownerId === actorId || member.permissions.has(PermissionFlagsBits.Administrator);
      } catch {
        return interaction.editReply('Could not verify your current server permissions. Execution was not started.');
      }
      if (!authorized) return interaction.editReply('Only the server owner or an Administrator can execute a governance plan.');

      let receipt;
      try {
        const feature = createFeature ? createFeature({ resolveGuild: async (id) => {
          if (id !== guildId) return null;
          const current = await interaction.client.guilds.fetch({ guild: guildId, force: true });
          return current?.id === guildId && current.ownerId ? current : null;
        } }) : createDiscordCommandGovernanceExecutionFeature(interaction.client);
        receipt = await feature.serverGovernanceExecutionSafety.execute({
          guildId,
          actorId,
          confirmation: interaction.options.getString('confirmation', true),
          deleteConfirmation: interaction.options.getString('delete-confirmation')
        });
      } catch {
        return interaction.editReply('Could not confirm the governance execution outcome. Review its status before retrying.');
      }

      const status = receiptLabel(receipt?.status) ?? 'UNKNOWN';
      const code = receiptLabel(receipt?.finalVerification?.code);
      return interaction.editReply(`Governance execution: ${status}${code ? ` (${code})` : ''}.`);
    }
  };
}

module.exports = { ...createServerGovernanceExecuteCommand(), createServerGovernanceExecuteCommand };
