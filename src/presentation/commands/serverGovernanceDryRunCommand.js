const { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { createServerGovernanceApprovedPlanFeature } = require('../../composition/serverGovernanceApprovedPlanFeature');
const { hasPermission } = require('../../modules/interactions/permissionGuard');
const { renderServerGovernanceDryRun } = require('../community/serverGovernanceDryRunRenderer');

const data = new SlashCommandBuilder().setName('server-governance-dry-run').setDescription('Read-only governance execution simulation.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
function createServerGovernanceDryRunCommand({ createApprovedFeature = createServerGovernanceApprovedPlanFeature, renderDryRun = renderServerGovernanceDryRun } = {}) {
  return { data, async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.guild) return interaction.editReply('這個指令只能在伺服器內使用。');
    if (!hasPermission(interaction, PermissionFlagsBits.Administrator)) return interaction.editReply('你需要 Administrator 權限才能執行治理 dry-run。');
    const dependencies = { resolveGuild: async (guildId) => guildId === interaction.guild.id ? interaction.guild : null };
    const request = { guildId: interaction.guild.id, actorId: interaction.user?.id };
    let result;
    try {
      const approved = createApprovedFeature(dependencies).serverGovernanceApprovedPlan;
      result = await approved.dryRun?.(request);
    } catch {
      // A failed fresh read cannot verify the saved plan.
    }
    if (!result?.preflight.ok) return interaction.editReply({
      content: 'Approved plan dry run blocked: ' + (result?.blockers.join(', ') || 'DRY_RUN_CONTEXT_UNAVAILABLE')
    });
    return interaction.editReply({
      ...renderDryRun(result),
      content: 'Approved plan: `' + result.planFingerprint + '`',
      files: [{ attachment: Buffer.from(JSON.stringify(result.operations, null, 2)), name: 'approved-plan-projection.json' }]
    });
  } };
}
const command = createServerGovernanceDryRunCommand();
module.exports = { ...command, createServerGovernanceDryRunCommand };
