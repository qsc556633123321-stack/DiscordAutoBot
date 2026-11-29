const assert = require('node:assert/strict');
const graph = require('../dependency-graph.json');
const { getServerGovernanceConfiguration } = require('../src/core/serverGovernanceConfiguration');
const { buildFullGuildDesiredState } = require('../src/domain/community/serverGovernanceDesiredState');
const { isAutomaticDeleteAllowed } = require('../src/domain/community/serverGovernanceExecutionPolicy');

// The aggregate runs recovery, backup, permission, HTTP and full-Guild tests
// before these independently verifiable release invariants.
assert.equal(graph.summary.architectureScore, 100);
assert.equal(graph.summary.circularCount, 0);
assert.equal(graph.violations.reverseLayer.length, 0);
assert.equal(getServerGovernanceConfiguration({}).executionEnabled, false);
for (const owner of ['UNKNOWN', 'USER_MANAGED', 'SYSTEM_PROTECTED', 'MANAGED_RUNTIME']) {
  assert.equal(isAutomaticDeleteAllowed({ owner, lifecycle: 'deprecated' }), false, owner);
}
const { resources } = buildFullGuildDesiredState();
assert.equal(resources.filter(row => row.type === 'category').length, 16);
assert.equal(resources.filter(row => row.type !== 'category').length, 43);
assert.equal(resources.filter(row => row.type === 'category' && row.key.startsWith('category:game:')).length, 10);
assert.equal(resources.filter(row => /archive|\u5c01\u5b58/i.test(`${row.key} ${row.displayName}`)).length, 0);
console.log('Kuro V1 release policy and architecture invariants passed.');
