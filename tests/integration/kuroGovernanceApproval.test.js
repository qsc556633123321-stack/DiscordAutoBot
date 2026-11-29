const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createGovernanceApproval } = require('../../apps/api/governance-approval');

test('approval proof binds each input and expires', () => {
  let clock = 1_790_000_000_000;
  const approval = createGovernanceApproval({ secret: 'test-only', now: () => clock });
  const scope = { guildId: 'g', actorId: 'a', sessionId: 's', planFingerprint: 'p', confirmation: 'exec', deleteConfirmation: 'delete' };
  const proof = approval.issue(scope);
  assert.equal(approval.verify(proof, scope), true);
  for (const field of Object.keys(scope)) assert.equal(approval.verify(proof, { ...scope, [field]: 'different' }), false, field);
  clock += 300_001;
  assert.equal(approval.verify(proof, scope), false);
});
