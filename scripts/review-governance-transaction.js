const fs = require('node:fs');
const path = require('node:path');
const { createJsonGovernanceExecutionTransactionStore } = require('../src/infrastructure/storage/jsonGovernanceExecutionTransactionStore');

try {
  const [action, filePath, guildId, transactionId, observedHash, actorId, reason] = process.argv.slice(2);
  if (!['inspect', 'recover', 'acknowledge'].includes(action) || !filePath || !path.isAbsolute(filePath) || !/^[0-9]{17,20}$/.test(guildId || '') || !fs.statSync(filePath).isFile()) {
    throw new Error('Usage: review-governance-transaction.js <inspect|recover|acknowledge> <absolute-journal> <guild-id> [transaction-id evidence-sha256 actor-id reason]');
  }
  const store = createJsonGovernanceExecutionTransactionStore({ filePath });
  if (action === 'recover') console.log(JSON.stringify({ markedForReview: store.recoverInterrupted({ guildId }) }));
  else if (action === 'inspect') console.log(JSON.stringify(store.listReviewHolds({ guildId }), null, 2));
  else store.acknowledgeReview({ guildId, transactionId, observedHash, actorId, reason });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
