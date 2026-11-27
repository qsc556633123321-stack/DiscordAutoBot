const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const requiredDocs = [
  'docs/PRODUCT_VISION.md',
  'docs/MASTER_ROADMAP.md',
  'docs/SYSTEM_ARCHITECTURE.md',
  'docs/CURRENT_STATE.md',
  'docs/API_CONTRACT.md',
  'docs/DATA_MODEL.md',
  'docs/MEMORY_ARCHITECTURE.md',
  'docs/LEARNING_ARCHITECTURE.md',
  'docs/SECURITY_POLICY.md',
  'docs/DESKTOP_COMPANION.md',
  'docs/TEST_STRATEGY.md',
  'docs/DEPLOYMENT.md',
  'docs/DECISIONS/ADR-001-kuro-modular-monolith.md'
];

for (const relativePath of requiredDocs) {
  assert.equal(fs.existsSync(path.join(root, relativePath)), true, `${relativePath} must exist`);
}

const currentState = fs.readFileSync(path.join(root, 'docs/CURRENT_STATE.md'), 'utf8');
const deployment = fs.readFileSync(path.join(root, 'docs/DEPLOYMENT.md'), 'utf8');
const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');

assert.match(currentState, /MAJOR_RELEASE_BLOCKED/);
assert.match(deployment, /separate, manually approved milestone/i);
assert.match(agents, /Kuro AI Product Foundation/);
console.log('Kuro AI foundation documentation tests passed.');
