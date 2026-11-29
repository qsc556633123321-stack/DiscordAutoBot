const { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { createServerGovernanceApprovedPlanFeature } = require('../../composition/serverGovernanceApprovedPlanFeature');
const { getServerGovernanceConfiguration } = require('../../core/serverGovernanceConfiguration');
const { hasPermission } = require('../../modules/interactions/permissionGuard');
const { renderApprovedPlan, renderPlanVerification } = require('../community/serverGovernanceApprovedPlanRenderer');
const { requiredConfirmation, requiredDeleteConfirmation } = require('../../domain/community/governanceExecutionTransaction');
const data = new SlashCommandBuilder().setName('server-governance-plan').setDescription('Compile and verify immutable governance plans.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addStringOption((option) => option.setName('action').setDescription('Plan action').setRequired(true).addChoices({ name: 'compile', value: 'compile' }, { name: 'show', value: 'show' }, { name: 'verify', value: 'verify' }, { name: 'prepare confirmation', value: 'confirmation' }));
function createServerGovernancePlanCommand({ createFeature = createServerGovernanceApprovedPlanFeature, governanceEnabled = () => getServerGovernanceConfiguration().governanceEnabled } = {}) {
  return { data, async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.guild) return interaction.editReply('這個指令只能在伺服器內使用。');
    if (interaction.guild.ownerId !== interaction.user.id && !hasPermission(interaction, PermissionFlagsBits.Administrator)) return interaction.editReply('你需要伺服器擁有者或 Administrator 權限才能編譯治理計畫。');
    const action = interaction.options.getString('action', true);
    if (['compile', 'verify', 'confirmation'].includes(action) && !governanceEnabled()) return interaction.editReply('Governance writes are disabled.');
    const feature = createFeature({ resolveGuild: async (guildId) => guildId === interaction.guild.id ? interaction.guild : null });
    if (action === 'compile') { const result = await feature.serverGovernanceApprovedPlan.compile({ guildId: interaction.guild.id, actorId: interaction.user.id }); return interaction.editReply(renderApprovedPlan(result.plan)); }
    if (action === 'verify') return interaction.editReply(renderPlanVerification(await feature.serverGovernanceApprovedPlan.verify({ guildId: interaction.guild.id, actorId: interaction.user.id })));
    if (action === 'confirmation') {
      const request = { guildId: interaction.guild.id, actorId: interaction.user.id };
      const record = feature.serverGovernanceApprovedPlan.latest(request);
      if (record?.storageStatus !== 'ACTIVE' || record.plan.status !== 'READY_FOR_EXECUTION_REVIEW') return interaction.editReply('No active executable plan.');
      const verification = await feature.serverGovernanceApprovedPlan.verify(request);
      if (verification.status !== 'VALID') return interaction.editReply(renderPlanVerification(verification));
      if (feature.serverGovernanceApprovedPlan.latest(request)?.plan?.planFingerprint !== record.plan.planFingerprint) return interaction.editReply('The active plan changed. Review it again.');
      const input = { ...request, planFingerprint: record.plan.planFingerprint };
      const deleteTargets = record.plan.operations.filter(item => ['DELETE_CHANNEL', 'DELETE_CATEGORY'].includes(item.type)).map(item => `${item.operationId}:${item.resourceId || item.canonicalTargetKey}`);
      return interaction.editReply([
        'Verified fingerprint: ' + input.planFingerprint,
        'Execution confirmation: ' + requiredConfirmation(input),
        ...(deleteTargets.length ? ['Irreversible targets: ' + deleteTargets.length, 'Separate deletion confirmation: ' + requiredDeleteConfirmation({ ...input, deleteTargets })] : [])
      ].join('\n'));
    }
    return interaction.editReply(renderApprovedPlan(feature.serverGovernanceApprovedPlan.latest({ guildId: interaction.guild.id })?.plan));
  } };
}
const command = createServerGovernancePlanCommand();
module.exports = { ...command, createServerGovernancePlanCommand };
