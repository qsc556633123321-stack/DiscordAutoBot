const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { createServerGovernancePlanCommand } = require('../../../src/presentation/commands/serverGovernancePlanCommand');
function interaction(action, administrator = true) { const replies = []; return { guild: { id: 'guild', ownerId: 'owner' }, user: { id: 'admin' }, memberPermissions: { has: (permission) => administrator && permission === PermissionFlagsBits.Administrator }, options: { getString: () => action }, deferReply: async () => {}, editReply: async (value) => replies.push(value), replies }; }
const plan = { status: 'NO_CHANGES', planFingerprint: 'gov-plan', summary: {}, blockedReasons: [], operations: [] };
const feature = { serverGovernanceApprovedPlan: { compile: async () => ({ plan }), latest: () => ({ plan }), verify: async () => ({ status: 'VALID', blockers: [] }) } };
const command = createServerGovernancePlanCommand({ createFeature: () => feature, governanceEnabled: () => true });
command.execute(interaction('compile')).then(async () => { const denied = interaction('show', false); await command.execute(denied); assert.equal(String(denied.replies[0]).includes('Administrator'), true); assert.equal(command.data.name, 'server-governance-plan'); console.log('Server governance plan command tests passed.'); });

void (async () => {
  const active = { storageStatus: 'ACTIVE', plan: { ...plan, status: 'READY_FOR_EXECUTION_REVIEW', operations: [{ type: 'DELETE_CHANNEL', operationId: 'delete', resourceId: 'channel' }] } };
  const input = interaction('confirmation');
  const handler = createServerGovernancePlanCommand({ governanceEnabled: () => true, createFeature: () => ({ serverGovernanceApprovedPlan: {
    latest: () => active, verify: async () => ({ status: 'VALID', blockers: [] })
  } }) });
  await handler.execute(input);
  assert.match(input.replies[0], /Execution confirmation: EXECUTE_/);
  assert.match(input.replies[0], /Separate deletion confirmation: DELETE_/);
})();

void (async () => {
  const disabled = createServerGovernancePlanCommand({ governanceEnabled: () => false, createFeature: () => assert.fail('disabled plan command constructed a writer') });
  for (const action of ['compile', 'verify', 'confirmation']) {
    const input = interaction(action);
    await disabled.execute(input);
    assert.match(input.replies[0], /writes are disabled/);
  }
})();
