const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { governanceDocument } = require('./governanceJsonDocument');

const GOVERNANCE_EXECUTION_TRANSACTIONS_FILE = path.join(__dirname, '..', '..', 'data', 'server-governance-execution-transactions.json');
const EMPTY_ROOT = Object.freeze({ schemaVersion: 1, guilds: {} });
function normalize(value) { return value && typeof value === 'object' && !Array.isArray(value) ? { schemaVersion: 1, guilds: value.guilds && typeof value.guilds === 'object' ? value.guilds : {} } : { schemaVersion: 1, guilds: {} }; }
function createFileLockCoordinator({ filePath, fileSystem = fs } = {}) {
  const locks = new Map();
  return Object.freeze({
    acquire({ guildId, ownerToken }) {
      const lockPath = `${filePath}.${guildId}.lock`;
      try {
        const descriptor = fileSystem.openSync(lockPath, 'wx');
        fileSystem.writeFileSync(descriptor, JSON.stringify({ guildId, ownerToken, acquiredAt: new Date().toISOString() }), 'utf8');
        fileSystem.closeSync(descriptor);
        locks.set(guildId, { lockPath, ownerToken });
        return true;
      } catch (error) {
        if (error?.code === 'EEXIST') return false;
        throw error;
      }
    },
    release({ guildId, ownerToken }) {
      const lock = locks.get(guildId);
      if (!lock || lock.ownerToken !== ownerToken) return false;
      try { fileSystem.unlinkSync(lock.lockPath); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      locks.delete(guildId);
      return true;
    }
  });
}
function createJsonGovernanceExecutionTransactionStore({ filePath = GOVERNANCE_EXECUTION_TRANSACTIONS_FILE, store = governanceDocument('transactions', require('./jsonStore')), lockCoordinator = createFileLockCoordinator({ filePath }) } = {}) {
  const read = () => normalize(store.readJson(filePath, EMPTY_ROOT));
  const update = (updater) => store.updateJson(filePath, (root) => updater(normalize(root)), EMPTY_ROOT);
  const active = new Set(['PENDING', 'VERIFYING', 'LOCKED', 'EXECUTING', 'ROLLING_BACK']);
  return Object.freeze({
    acquireLock({ guildId, planFingerprint, ownerToken }) { if (!lockCoordinator.acquire({ guildId, ownerToken })) return false; let acquired = false; try { update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [], lock: null }; if (!guild.lock) { root.guilds[guildId] = { ...guild, lock: { planFingerprint, ownerToken, acquiredAt: new Date().toISOString() } }; acquired = true; } return root; }); } catch (error) { lockCoordinator.release({ guildId, ownerToken }); throw error; } if (!acquired) lockCoordinator.release({ guildId, ownerToken }); return acquired; },
    releaseLock({ guildId, ownerToken }) { let released = false; update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [] }; if (guild.lock?.ownerToken !== ownerToken) return root; root.guilds[guildId] = { ...guild, lock: null }; released = true; return root; }); if (released) lockCoordinator.release({ guildId, ownerToken }); return released; },
    findSucceededPlan({ guildId, planFingerprint }) { return (read().guilds[guildId]?.transactions || []).find((item) => item.planFingerprint === planFingerprint && item.status === 'SUCCEEDED') || null; },
    findActiveTransaction({ guildId }) { return (read().guilds[guildId]?.transactions || []).find((item) => active.has(item.status) || item.status === 'INTERRUPTED_REQUIRES_REVIEW') || null; },
    createTransaction({ transaction }) { update((root) => { const guild = root.guilds[transaction.guildId] || { transactions: [], audit: [], lock: null }; root.guilds[transaction.guildId] = { ...guild, transactions: [...guild.transactions, { ...transaction }] }; return root; }); },
    updateTransaction({ transactionId, patch }) { update((root) => { for (const [guildId, guild] of Object.entries(root.guilds)) { const index = guild.transactions.findIndex((item) => item.transactionId === transactionId); if (index >= 0) { const transactions = [...guild.transactions]; transactions[index] = { ...transactions[index], ...patch, updatedAt: new Date().toISOString() }; root.guilds[guildId] = { ...guild, transactions }; break; } } return root; }); },
    recordAudit({ guildId, ...event }) { update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [], lock: null }; root.guilds[guildId] = { ...guild, audit: [...guild.audit, { guildId, ...event }] }; return root; }); },
    recoverInterrupted({ guildId }) {
      const ownerToken = randomUUID();
      if (!lockCoordinator.acquire({ guildId, ownerToken })) return 0;
      try {
        let recovered = 0; update((root) => { const guild = root.guilds[guildId] || { transactions: [], audit: [], lock: null }; if (guild.lock) return root; const transactions = guild.transactions.map((item) => active.has(item.status) ? (recovered += 1, { ...item, status: 'INTERRUPTED_REQUIRES_REVIEW', updatedAt: new Date().toISOString() }) : item); root.guilds[guildId] = { ...guild, transactions, audit: recovered ? [...guild.audit, { guildId, event: 'INTERRUPTED_REQUIRES_REVIEW', timestamp: new Date().toISOString() }] : guild.audit }; return root; }); return recovered;
      } finally { lockCoordinator.release({ guildId, ownerToken }); }
    },
    listTransactions({ guildId }) { return Object.freeze([...(read().guilds[guildId]?.transactions || [])]); },
    listAudit({ guildId }) { return Object.freeze([...(read().guilds[guildId]?.audit || [])]); }
  });
}
module.exports = { GOVERNANCE_EXECUTION_TRANSACTIONS_FILE, createFileLockCoordinator, createJsonGovernanceExecutionTransactionStore };
