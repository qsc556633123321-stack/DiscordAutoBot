const { createHmac, timingSafeEqual } = require('node:crypto');

const approvalLifetimeMs = 5 * 60_000;

function createGovernanceApproval({ secret, now = Date.now }) {
  const signature = (issuedAt, { guildId, actorId, sessionId, planFingerprint, confirmation, deleteConfirmation }) =>
    createHmac('sha256', secret).update(JSON.stringify(['governance-approval-v1', issuedAt, guildId, actorId, sessionId,
      planFingerprint, confirmation, deleteConfirmation || null])).digest();

  return Object.freeze({
    issue(scope) {
      const issuedAt = now();
      return `${issuedAt}.${signature(issuedAt, scope).toString('hex')}`;
    },
    verify(proof, scope) {
      if (typeof proof !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/.test(proof) ||
        typeof scope.planFingerprint !== 'string' || !scope.planFingerprint || scope.planFingerprint.length > 128) return false;
      const [issued, tag] = proof.split('.');
      const issuedAt = Number(issued), age = now() - issuedAt;
      return age >= 0 && age <= approvalLifetimeMs && timingSafeEqual(Buffer.from(tag, 'hex'), signature(issuedAt, scope));
    }
  });
}

module.exports = { createGovernanceApproval };
