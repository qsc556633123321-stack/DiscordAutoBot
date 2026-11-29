const assert = require('node:assert/strict');
const { createJsonGovernanceApprovedPlanStore } = require('../../../src/infrastructure/storage/jsonGovernanceApprovedPlanStore');
const { governanceDocument } = require('../../../src/infrastructure/storage/governanceJsonDocument');
let root = { schemaVersion: 1, guilds: {} };
const document = governanceDocument('plans', {
  readJsonStrict: () => structuredClone(root),
  updateJsonStrict: (_path, updater) => { root = updater(structuredClone(root)); return root; }
});
const store = createJsonGovernanceApprovedPlanStore({ filePath: 'memory.json', store: document });
const first = { guildId: 'guild', schemaVersion: 3, operations: [], planFingerprint: 'first', compiledAt: '2026-01-01T00:00:00.000Z' };
const second = { guildId: 'guild', schemaVersion: 4, operations: [], planFingerprint: 'second', compiledAt: '2026-01-02T00:00:00.000Z' };
store.savePlan({ plan: first, actorId: 'admin' });
assert.deepEqual(store.loadLatestPlan({ guildId: 'guild' }).plan, first);
store.savePlan({ plan: second, actorId: 'admin' });
assert.equal(store.loadLatestPlan({ guildId: 'guild' }).plan.planFingerprint, 'second');
assert.equal(store.listPlans({ guildId: 'guild' }).filter((record) => record.storageStatus === 'SUPERSEDED').length, 1);
assert.deepEqual(store.listPlans({ guildId: 'guild' }).find(record => record.storageStatus === 'SUPERSEDED').plan, first);
assert.equal(store.listAudit({ guildId: 'guild' }).some((event) => event.event === 'PLAN_SUPERSEDED'), true);
store.recordVerification({ guildId: 'guild', planFingerprint: 'second', actorId: 'admin', result: { status: 'VALID', blockers: [] } });
store.recordVerification({ guildId: 'guild', planFingerprint: 'second', actorId: 'admin', result: { status: 'BLOCKED', blockers: ['PLAN_STALE'] } });
assert.equal(store.listAudit({ guildId: 'guild' }).some((event) => event.event === 'PLAN_VERIFICATION_PASSED'), true);
assert.equal(store.listAudit({ guildId: 'guild' }).some((event) => event.event === 'PLAN_VERIFICATION_FAILED'), true);
console.log('JSON governance approved-plan store tests passed.');
