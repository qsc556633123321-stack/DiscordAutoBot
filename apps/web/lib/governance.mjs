const endpoints = { preview: 'community-preview', history: 'governance-history' };
const verificationEvents = new Set(['PLAN_VERIFICATION_PASSED', 'PLAN_VERIFICATION_FAILED']);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const recordList = (value) => Array.isArray(value) && value.every(isRecord);
const isText = (value) => typeof value === 'string' && value.length > 0;
const optionalText = (value) => value == null || typeof value === 'string';

function validHistory(result, guildId) {
  return result.guildId === guildId
    && [result.plans, result.decisions, result.audit].every(recordList)
    && result.plans.every((plan) => isText(plan.status) && optionalText(plan.planFingerprint)
      && optionalText(plan.reviewedAt) && optionalText(plan.risk))
    && result.audit.filter(({ event }) => verificationEvents.has(event)).every((entry) =>
      entry.guildId === guildId && isText(entry.planFingerprint) && isText(entry.timestamp)
      && (entry.blockers === undefined || (Array.isArray(entry.blockers) && entry.blockers.every(isText))))
    && (result.transactions === undefined || (recordList(result.transactions) && result.transactions.every((row) =>
      isText(row.transactionId) && optionalText(row.planFingerprint) && isText(row.status)
      && optionalText(row.startedAt) && optionalText(row.finishedAt) && typeof row.requiresReview === 'boolean')));
}

export async function readGovernance(apiFetch, view, guildId, signal) {
  const result = await apiFetch(`/api/guilds/${encodeURIComponent(guildId)}/${endpoints[view]}`, {
    method: 'GET',
    cache: 'no-store',
    signal
  });
  if (signal?.aborted) return null;
  if (result?.ok === false) return { status: 'error', error: result.error };

  const valid = result?.ok === true && (view === 'history'
    ? validHistory(result, guildId)
    : result.snapshot?.guildId === guildId && [
        result.snapshot.categories, result.snapshot.channels, result.desired?.resources,
        result.diff?.actions, result.reconciliation?.issues
      ].every(recordList));

  return valid ? { status: 'ready', data: result } : { status: 'error', error: 'invalid_response' };
}

export function buildHistorySections(data) {
  return {
    plans: newestFirst(data.plans, 'reviewedAt'),
    verifications: newestFirst(data.audit.filter(({ event }) => verificationEvents.has(event)), 'timestamp'),
    transactions: data.transactions === undefined ? null : newestFirst(data.transactions, 'startedAt')
  };
}

export function groupChannels(categories, channels, desired = false) {
  const id = desired ? 'key' : 'id';
  const parent = desired ? 'parentKey' : 'parentId';
  const groups = new Map(categories.map((category) => [category[id], { category, channels: [] }]));
  const uncategorized = [];
  for (const channel of channels) {
    (groups.get(channel[parent])?.channels ?? uncategorized).push(channel);
  }
  return { groups: [...groups.values()], uncategorized };
}

export function buildPreviewRows(data) {
  const types = new Map([
    ...data.snapshot.categories.map(({ id }) => [id, 'category']),
    ...data.snapshot.channels.map(({ id, type }) => [id, type]),
    ...data.desired.resources.map(({ key, type }) => [key, type])
  ]);
  const riskOrder = ['high', 'medium', 'low', 'none'];
  function rows(items) {
    return items.map((item) => ({
      ...item,
      resourceType: item.resourceType || types.get(item.targetKey) || types.get(item.channelId || item.candidateIds?.[0])
    })).sort((left, right) => {
      const rank = (risk) => riskOrder.includes(risk) ? riskOrder.indexOf(risk) : riskOrder.length;
      return rank(left.risk) - rank(right.risk);
    });
  }
  return { issues: rows(data.reconciliation.issues), actions: rows(data.diff.actions) };
}

export function newestFirst(items, field) {
  const timestamp = (item) => Date.parse(item[field]) || 0;
  return [...items].sort((left, right) => timestamp(right) - timestamp(left));
}
