const path = require('node:path');
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { governanceDocument } = require('./governanceJsonDocument');
const { acquireGovernanceProcessLock } = require('./governanceProcessLock');
const jsonStore = require('./jsonStore');

const GOVERNANCE_EXECUTION_TRANSACTIONS_FILE = path.join(__dirname, '..', '..', 'data', 'server-governance-execution-transactions.json');
const EMPTY_ROOT = Object.freeze({ schemaVersion: 1, guilds: {} });
function normalize(value) { return value && typeof value === 'object' && !Array.isArray(value) ? { schemaVersion: 1, guilds: value.guilds && typeof value.guilds === 'object' ? value.guilds : {} } : { schemaVersion: 1, guilds: {} }; }
function createFileLockCoordinator({ filePath } = {}) {
  let owner;
  return Object.freeze({
    owns({ guildId, ownerToken }) { return owner?.guildId === guildId && owner?.ownerToken === ownerToken; },
    acquire({ guildId, ownerToken }) {
      if (owner || !ownerToken || !/^[\w-]+$/.test(guildId)) return false;
      if (fs.existsSync(`${filePath}.${guildId}.lock`)) return false;
      const release = acquireGovernanceProcessLock(filePath + '.execution.sqlite');
      if (!release) return false;
      owner = { guildId, ownerToken, release };
      return true;
    },
    release({ guildId, ownerToken }) {
      if (owner?.guildId !== guildId || owner?.ownerToken !== ownerToken) return false;
      owner.release();
      owner = undefined;
      return true;
    }
  });
}
function updateJournal(filePath, updater, fallback) {
  const release = acquireGovernanceProcessLock(filePath + '.writer.sqlite');
  if (!release) throw Object.assign(new Error('Governance journal writer busy'), { code: 'GOVERNANCE_JOURNAL_BUSY' });
  try {
    if (fs.existsSync(filePath + '.write.lock')) throw new Error('Legacy governance writer lock requires offline review');
    return jsonStore.writeJsonAtomic(filePath, updater(jsonStore.readJsonStrict(filePath, fallback)), { durable: true });
  } finally { release(); }
}
function createJsonGovernanceExecutionTransactionStore({ filePath = GOVERNANCE_EXECUTION_TRANSACTIONS_FILE, store = governanceDocument('transactions', { ...jsonStore, updateJsonStrict: updateJournal }), lockCoordinator = createFileLockCoordinator({ filePath }) } = {}) {
  const read = () => normalize(store.readJson(filePath, EMPTY_ROOT));
  const update = (updater) => store.updateJson(filePath, (root) => updater(normalize(root)), EMPTY_ROOT);
  const active = new Set(['PENDING', 'VERIFYING', 'LOCKED', 'EXECUTING', 'ROLLING_BACK']);
  const reviewRequired = item => ['INTERRUPTED_REQUIRES_REVIEW', 'PARTIAL_ROLLBACK'].includes(item.status);
  const evidenceHash = item => createHash('sha256').update(JSON.stringify(item)).digest('hex');
  return Object.freeze({
    async withApprovalInputWriteLock({ guildId }, write) {
      const owner = { guildId, ownerToken: randomUUID() };
      if (!lockCoordinator.acquire(owner)) {
        throw Object.assign(new Error('Governance execution lock unavailable'), { code: 'EXECUTION_LOCKED' });
      }
      // Approval writers share execution's process lock without writing journal ownership.
      try { return await write(); }
      finally { lockCoordinator.release(owner); }
    },
    acquireLock({ guildId, planFingerprint, ownerToken }) { if (!lockCoordinator.acquire({ guildId, ownerToken })) return false; let acquired = false; try { update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [], lock: null }; if (!guild.lock) { root.guilds[guildId] = { ...guild, lock: { protocol: "sqlite-v1", planFingerprint, ownerToken, acquiredAt: new Date().toISOString() } }; acquired = true; } return root; }); } catch (error) { lockCoordinator.release({ guildId, ownerToken }); throw error; } if (!acquired) lockCoordinator.release({ guildId, ownerToken }); return acquired; },
    releaseLock({ guildId, ownerToken }) {
      const owner = { guildId, ownerToken };
      if (lockCoordinator.owns && !lockCoordinator.owns(owner)) return false;
      try {
        let released = false;
        update(root => {
          const guild = root.guilds[guildId];
          if (guild?.lock?.ownerToken !== ownerToken) return root;
          guild.lock = null;
          released = true;
          return root;
        });
        return released;
      } finally { lockCoordinator.release(owner); }
    },
    findSucceededPlan({ guildId, planFingerprint }) { return (read().guilds[guildId]?.transactions || []).find((item) => item.planFingerprint === planFingerprint && item.status === 'SUCCEEDED') || null; },
    findActiveTransaction({ guildId }) { return (read().guilds[guildId]?.transactions || []).find((item) => active.has(item.status) || ['INTERRUPTED_REQUIRES_REVIEW', 'PARTIAL_ROLLBACK'].includes(item.status)) || null; },
    findReviewedPlan({ guildId, planFingerprint }) {
      return (read().guilds[guildId]?.transactions || []).find(item => item.planFingerprint === planFingerprint && item.status === 'REVIEWED_DO_NOT_REPLAY') || null;
    },
    createTransaction({ transaction }) { update((root) => { const guild = root.guilds[transaction.guildId] || { transactions: [], audit: [], lock: null }; root.guilds[transaction.guildId] = { ...guild, transactions: [...guild.transactions, { ...transaction }] }; return root; }); },
    updateTransaction({ transactionId, patch }) { update((root) => { for (const [guildId, guild] of Object.entries(root.guilds)) { const index = guild.transactions.findIndex((item) => item.transactionId === transactionId); if (index >= 0) { const transactions = [...guild.transactions]; transactions[index] = { ...transactions[index], ...patch, updatedAt: new Date().toISOString() }; root.guilds[guildId] = { ...guild, transactions }; break; } } return root; }); },
    recordAudit({ guildId, ...event }) { update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [], lock: null }; root.guilds[guildId] = { ...guild, audit: [...guild.audit, { guildId, ...event }] }; return root; }); },
    recoverInterrupted({ guildId }) {
      const ownerToken = randomUUID();
      if (!lockCoordinator.acquire({ guildId, ownerToken })) return 0;
      try {
        let recovered = 0;
        update((root) => {
          const guild = root.guilds[guildId];
          if (!guild) return root;
          if (guild.lock && guild.lock.protocol !== 'sqlite-v1') throw new Error('Legacy governance ownership requires offline review');
          const timestamp = new Date().toISOString();
          const transactions = guild.transactions.map((item) => active.has(item.status) ? (recovered += 1, { ...item, status: 'INTERRUPTED_REQUIRES_REVIEW', updatedAt: timestamp }) : item);
          if (!guild.lock && !recovered) return root;
          root.guilds[guildId] = { ...guild, transactions, lock: null, audit: [...guild.audit, { guildId, event: 'INTERRUPTED_REQUIRES_REVIEW', timestamp, recovered, priorOwnerToken: guild.lock?.ownerToken ?? null }] };
          return root;
        });
        return recovered;
      } finally { lockCoordinator.release({ guildId, ownerToken }); }
    },
    listTransactions({ guildId }) { return Object.freeze([...(read().guilds[guildId]?.transactions || [])]); },
    listReviewHolds({ guildId }) {
      return (read().guilds[guildId]?.transactions || []).filter(reviewRequired).map(transaction => ({ transaction, evidenceHash: evidenceHash(transaction) }));
    },
    acknowledgeReview({ guildId, transactionId, observedHash, actorId, reason }) {
      if (![transactionId, actorId, reason].every(value => typeof value === 'string' && value.trim())) throw new Error('Incomplete governance review acknowledgement');
      const ownerToken = randomUUID();
      if (!lockCoordinator.acquire({ guildId, ownerToken })) throw new Error('Governance execution lock unavailable');
      try {
        update(root => {
          const guild = root.guilds[guildId];
          const transaction = guild?.transactions.find(item => item.transactionId === transactionId);
          if (guild?.lock || !transaction || !reviewRequired(transaction) || !transaction.planFingerprint || evidenceHash(transaction) !== observedHash) {
            throw new Error('Governance review no longer matches journal evidence');
          }
          const timestamp = new Date().toISOString();
          guild.transactions = guild.transactions.map(item => item === transaction ? { ...item, status: 'REVIEWED_DO_NOT_REPLAY', reviewedAt: timestamp } : item);
          guild.audit.push({ guildId, transactionId, actorId, reason, timestamp, observedHash, event: 'REVIEWED_DO_NOT_REPLAY' });
          return root;
        });
      } finally { lockCoordinator.release({ guildId, ownerToken }); }
    },
    listAudit({ guildId }) { return Object.freeze([...(read().guilds[guildId]?.audit || [])]); }
  });
}
module.exports = { GOVERNANCE_EXECUTION_TRANSACTIONS_FILE, createFileLockCoordinator, createJsonGovernanceExecutionTransactionStore };
