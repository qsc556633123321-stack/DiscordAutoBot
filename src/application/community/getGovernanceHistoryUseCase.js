const { assertGovernancePlanRepository, assertGovernanceDecisionRepository, assertGovernanceAuditRepository } = require('./ports/GovernancePersistenceRepositories');
function planStatus(record) { const status = record?.storageStatus || record?.plan?.status || 'UNKNOWN'; if (status === 'ACTIVE') return 'PENDING_REVIEW'; if (status === 'SUPERSEDED') return 'STALE'; return status; }
function createGovernanceHistoryUseCase({ planRepository, decisionRepository, auditRepository, transactionRepository } = {}) {
  assertGovernancePlanRepository(planRepository); assertGovernanceDecisionRepository(decisionRepository); assertGovernanceAuditRepository(auditRepository);
  return Object.freeze({ getHistory({ guildId }) {
    const plans = planRepository.listPlans({ guildId }).map((record) => Object.freeze({ status: planStatus(record), planFingerprint: record.plan?.planFingerprint || null, reviewedBy: record.createdBy || null, reviewedAt: record.createdAt || null, risk: record.plan?.status === 'BLOCKED' ? 'high' : 'medium' }));
    const transactions = transactionRepository?.listTransactions({ guildId }).filter(row => row.guildId === guildId).map(row => Object.freeze({
      transactionId: row.transactionId, planFingerprint: row.planFingerprint, status: row.status,
      startedAt: row.startedAt ?? null, finishedAt: row.receipt?.finishedAt ?? null,
      requiresReview: ['INTERRUPTED_REQUIRES_REVIEW', 'PARTIAL_ROLLBACK'].includes(row.status)
    })) || [];
    const audit = auditRepository.listAudit({ guildId }).filter(row => row.guildId === guildId).map(row => Object.freeze({
      guildId, event: row.event, timestamp: row.timestamp, actorId: row.actorId,
      planFingerprint: row.planFingerprint, transactionId: row.transactionId
    }));
    return Object.freeze({ guildId, plans: Object.freeze(plans), transactions: Object.freeze(transactions), decisions: decisionRepository.listDecisions({ guildId }), audit: Object.freeze(audit) });
  } });
}
module.exports = { createGovernanceHistoryUseCase };
