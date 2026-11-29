const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServerGovernanceDryRunCommand } = require('../../../src/presentation/commands/serverGovernanceDryRunCommand');

function fixture(dryRun, { authorized = true } = {}) {
  const calls = [];
  const guild = { id: 'g1' };
  const interaction = {
    guild, user: { id: 'admin' }, memberPermissions: { has: () => authorized },
    deferReply: async () => calls.push('defer'), editReply: async (value) => calls.push(value)
  };
  const command = createServerGovernanceDryRunCommand({
    createApprovedFeature: ({ resolveGuild }) => ({ serverGovernanceApprovedPlan: {
      latest: () => assert.fail('the composition dry-run owns the record read'),
      verify: () => assert.fail('verification audit writes are forbidden'),
      async dryRun(request) {
        assert.deepEqual(request, { guildId: 'g1', actorId: 'admin' });
        assert.equal(await resolveGuild('g1'), guild);
        assert.equal(await resolveGuild('other'), null);
        return dryRun();
      }
    } }),
    renderDryRun: (result) => ({ embeds: [result.summary] })
  });
  return { calls, execute: () => command.execute(interaction) };
}

test('renders the saved plan fingerprint and the operations in projected order', async () => {
  const operations = [{ operationId: 'b' }, { operationId: 'a' }];
  const summary = { created: 2 };
  const run = fixture(() => ({ preflight: { ok: true }, planFingerprint: 'gov-saved', operations, summary }));
  await run.execute();
  const [defer, reply] = run.calls;
  assert.equal(defer, 'defer');
  assert.equal(reply.content, 'Approved plan: `gov-saved`');
  assert.deepEqual(reply.embeds, [summary]);
  assert.deepEqual(JSON.parse(reply.files[0].attachment.toString()), operations);
});

test('fails closed for stale roles, missing plans, failed reads, and non-administrators', async () => {
  for (const reason of ['PLAN_PRINCIPALS_CHANGED', 'PLAN_NOT_FOUND', 'DRY_RUN_CONTEXT_UNAVAILABLE']) {
    const run = fixture(() => {
      if (reason === 'DRY_RUN_CONTEXT_UNAVAILABLE') throw new Error('local read failed');
      return { preflight: { ok: false }, blockers: [reason] };
    });
    await run.execute();
    assert.deepEqual(run.calls.at(-1), { content: 'Approved plan dry run blocked: ' + reason });
  }
  const unauthorized = fixture(() => assert.fail('authorization must precede reads'), { authorized: false });
  await unauthorized.execute();
  assert.match(unauthorized.calls.at(-1), /Administrator/);
});
