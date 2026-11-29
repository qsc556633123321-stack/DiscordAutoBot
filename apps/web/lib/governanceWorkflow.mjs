const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.length > 0;
const strings = (values) => Array.isArray(values) && values.every(text);
const deleteTypes = new Set(['DELETE_CHANNEL', 'DELETE_CATEGORY']);
const operationTypes = new Set(['CREATE_CATEGORY', 'CREATE_CHANNEL', 'RENAME_RESOURCE', 'MOVE_RESOURCE', 'UPDATE_PERMISSIONS', 'REORDER_CHANNELS', ...deleteTypes]);
export const decisions = ['KEEP', 'DELETE', 'ADOPT_CANONICAL', 'IGNORE_GOVERNANCE'];

export function deletionTargets(plan) {
  return plan?.operations.filter(({ type }) => deleteTypes.has(type)) ?? [];
}

function validPlan(plan, guildId) {
  return record(plan) && plan.guildId === guildId && text(plan.planFingerprint) && text(plan.status)
    && strings(plan.blockedReasons) && Array.isArray(plan.operations)
    && plan.operations.every((op) => record(op) && operationTypes.has(op.type) && text(op.operationId)
      && (op.type === 'REORDER_CHANNELS' ? Array.isArray(op.ordering?.groups) : text(op.resourceId) || text(op.canonicalTargetKey)));
}

function validPreview(preview) {
  const entries = preview?.reviewManifest?.entries;
  return Array.isArray(entries) && entries.every((row) => record(row) && text(row.resourceId)
    && text(row.resourceName) && text(row.resourceType) && text(row.decisionState) && text(row.reason));
}

export function canonicalTargets(tree, type) {
  if (!Array.isArray(tree)) return [];
  return tree.flatMap((node) => {
    if (!record(node)) return [];
    return [
      ...(node.type === type && text(node.key) && text(node.displayName) ? [node] : []),
      ...canonicalTargets(node.children, type)
    ];
  });
}

function requestBody(action, input) {
  switch (action) {
    case 'inspect': case 'compile': case 'reconcile': return { action };
    case 'verify': case 'dry-run':
      return text(input.planFingerprint) ? { action, planFingerprint: input.planFingerprint } : null;
    case 'decide': {
      const { resourceId, decision, canonicalTargetKey } = input;
      if (!text(resourceId) || !decisions.includes(decision)) return null;
      if (decision === 'ADOPT_CANONICAL' && !text(canonicalTargetKey)) return null;
      return { action, resourceId, decision, ...(decision === 'ADOPT_CANONICAL' ? { canonicalTargetKey } : {}) };
    }
    case 'approval': return text(input.planFingerprint) ? { action, planFingerprint: input.planFingerprint } : null;
    case 'receipt': return text(input.transactionId) ? { action, transactionId: input.transactionId } : null;
    default: return null;
  }
}

async function post(apiFetch, guildId, route, body, signal) {
  return apiFetch(`/api/guilds/${encodeURIComponent(guildId)}/${route}`, {
    method: 'POST', cache: 'no-store', signal, body: JSON.stringify(body)
  });
}

export async function runGovernanceAction(apiFetch, guildId, action, input = {}, signal) {
  const body = requestBody(action, input);
  if (!body) return { ok: false, error: 'invalid_governance_request' };
  const result = await post(apiFetch, guildId, 'governance-workflow', body, signal);
  if (signal?.aborted) return null;
  if (result?.ok === false) return result;
  if (result?.ok !== true || (result.guildId != null && result.guildId !== guildId)) return invalidResponse();

  switch (action) {
    case 'inspect': return validPreview(result.preview) && (result.activePlan === null || validPlan(result.activePlan, guildId))
      ? result : invalidResponse();
    case 'decide': return validPreview(result.preview) ? result : invalidResponse();
    case 'reconcile': return validPreview(result.preview) && validPlan(result.reconciliationPlan, guildId)
      && (result.activePlan === null || validPlan(result.activePlan, guildId)) ? result : invalidResponse();
    case 'compile': return validPlan(result.plan, guildId) ? result : invalidResponse();
    case 'verify': {
      const { verification } = result;
      return record(verification) && ['VALID', 'BLOCKED'].includes(verification.status) && strings(verification.blockers)
        && verification.planFingerprint === input.planFingerprint ? result : invalidResponse();
    }
    case 'dry-run': return record(result.simulation) ? result : invalidResponse();
    case 'approval': return text(result.approvalProof) && text(result.confirmation) && result.confirmation.length <= 128
      && (result.deleteConfirmation == null || (text(result.deleteConfirmation) && result.deleteConfirmation.length <= 128))
      && Boolean(result.deleteConfirmation) === Boolean(input.hasDeletions)
      && result.planFingerprint === input.planFingerprint ? result : invalidResponse();
    case 'receipt': return result.receipt?.transactionId === input.transactionId
      && (result.receipt.guildId == null || result.receipt.guildId === guildId)
      && text(result.receipt.status) ? result : invalidResponse();
    default: return invalidResponse();
  }
}

function invalidResponse() { return { ok: false, error: 'invalid_response' }; }

export function executionBody(plan, verification, approval, confirmation, deleteConfirmation) {
  if (plan?.status !== 'READY_FOR_EXECUTION_REVIEW' || !plan.operations.length || plan.blockedReasons.length
    || verification?.planFingerprint !== plan.planFingerprint || verification.status !== 'VALID' || verification.blockers.length
    || approval?.planFingerprint !== plan.planFingerprint || !text(approval.approvalProof) || !text(approval.confirmation) || confirmation !== approval.confirmation) return null;
  const body = { planFingerprint: plan.planFingerprint, approvalProof: approval.approvalProof, confirmation };
  if (deletionTargets(plan).length) {
    return text(approval.deleteConfirmation) && deleteConfirmation === approval.deleteConfirmation
      ? { ...body, deleteConfirmation } : null;
  }
  return approval.deleteConfirmation == null ? body : null;
}

export async function executeGovernance(apiFetch, guildId, fingerprint, body, signal) {
  if (!body) return { ok: false, error: 'invalid_governance_request' };
  const result = await post(apiFetch, guildId, 'governance-execution', body, signal);
  if (signal?.aborted) return null;
  if (result?.ok === false) return result;
  if (result?.ok !== true || result.status !== 'SUCCEEDED' || result.planFingerprint !== fingerprint || !text(result.transactionId)) {
    return { ok: false, error: 'governance_outcome_unconfirmed' };
  }
  return result;
}
