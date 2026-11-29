'use client';

import { useEffect, useState } from 'react';
import GovernanceHistory from '../../../components/GovernanceHistory';
import GovernanceWorkflow from '../../../components/GovernanceWorkflow';
import LoadingSkeleton from '../../../components/LoadingSkeleton';
import { Card, CardDescription, CardTitle } from '../../../components/ui/card';
import { apiFetch } from '../../../lib/api';
import { buildPreviewRows, groupChannels, readGovernance } from '../../../lib/governance.mjs';
import { useGuildId } from '../../../lib/useGuild';

const labels = { KEEP: '維持', RENAME: '改名', MOVE: '移動', CREATE: '建立', PERMISSION_REVIEW: '權限審核', DUPLICATE_REVIEW: '重複審核', DELETE_CANDIDATE: '刪除候選' };
const reconciliationLabels = { MATCHED: '已驗證', MISSING_BINDING: '缺少綁定', STALE_BINDING: '過期綁定', DUPLICATE_CANDIDATE: '重複候選', AMBIGUOUS_MATCH: '模糊匹配', PERMISSION_DRIFT: '權限漂移', UNMANAGED_RESOURCE: '未管理資源' };
function Tree({ title, categories, channels, desired }) {
  const { groups, uncategorized } = groupChannels(categories, channels, desired);
  function renderChannels(items) {
    return items.map((channel) => <li key={channel.id || channel.key} className="mt-1 break-words text-discord-muted">
      {channel.name || channel.displayName} <span className="break-all text-xs">{channel.id || channel.key}</span>
    </li>);
  }
  return <Card className="min-w-0"><CardTitle>{title}</CardTitle>
    <div className="mt-4 space-y-3 text-sm">
      {groups.map(({ category, channels: children }) => <div key={category.id || category.key} className="border-l-2 border-white/15 pl-3">
        <div className="break-words font-medium text-white">{category.name || category.displayName}</div>
        <ul>{renderChannels(children)}</ul>
      </div>)}
      {uncategorized.length > 0 && <div className="border-l-2 border-white/15 pl-3">
        <div className="font-medium text-white">未分類</div>
        <ul>{renderChannels(uncategorized)}</ul>
      </div>}
    </div>
  </Card>;
}

export default function CommunityPreviewPage() {
  const guildId = useGuildId();
  if (!guildId) return <Card><CardTitle>社群結構預覽</CardTitle><CardDescription>請先選擇伺服器。</CardDescription></Card>;
  return <GuildGovernance key={guildId} guildId={guildId} />;
}

function useGovernance(view, guildId, revision = 0) {
  const [result, setResult] = useState({ status: 'loading' });
  useEffect(() => {
    const request = new AbortController();
    readGovernance(apiFetch, view, guildId, request.signal).then((next) => {
      if (!request.signal.aborted && next) setResult(next);
    });
    return () => request.abort();
  }, [view, guildId, revision]);
  return result;
}

function GuildGovernance({ guildId }) {
  const preview = useGovernance('preview', guildId);
  const [revision, setRevision] = useState(0);
  const history = useGovernance('history', guildId, revision);
  return <div className="space-y-5">
    <Card><CardTitle>社群結構預覽</CardTitle><CardDescription>Guild ID: {guildId}</CardDescription></Card>
    <GovernanceWorkflow guildId={guildId} onHistoryChanged={() => setRevision((value) => value + 1)} />
    <GovernanceHistory result={history} />
    {preview.status === 'ready' ? <Preview data={preview.data} />
      : preview.status === 'loading' ? <div role="status" aria-label="載入結構預覽"><LoadingSkeleton rows={3} /></div>
        : <Card><p role="alert" className="text-sm text-red-200">無法載入此伺服器的結構預覽。</p></Card>}
  </div>;
}

function Preview({ data }) {
  const [resourceFilter, setResourceFilter] = useState('all');
  const { actions, issues: allIssues } = buildPreviewRows(data);
  const desired = data.desired.resources;
  const desiredCategories = desired.filter((resource) => resource.type === 'category');
  const desiredChannels = desired.filter((resource) => resource.type !== 'category');
  const issues = allIssues.filter((issue) => resourceFilter === 'all' || issue.resourceType === resourceFilter);
  const readiness = data.migrationReadiness;
  return <div className="space-y-5">
    <Card><CardTitle>資料來源與遷移準備</CardTitle><CardDescription>快照時間：{data.snapshot.capturedAt || '未提供'}</CardDescription><div className="mt-3 text-sm text-discord-muted">正式來源：{readiness?.primarySource || '未提供'} · 資料庫：{readiness?.databaseStatus || '未提供'} · Dry run 寫入：{readiness?.migrationDryRun?.writes ?? '未提供'}</div>{readiness?.reconciliation?.issues?.length ? <div className="mt-3 space-y-2">{readiness.reconciliation.issues.map((item, index) => <div key={`${item.type}-${item.key}-${index}`} className="rounded border border-white/10 bg-white/5 p-2 text-xs">{item.status} · {item.type} · {item.key} · 風險：{item.risk}</div>)}</div> : null}</Card>
    <div className="grid gap-5 lg:grid-cols-2"><Tree title="目前 Discord 結構" categories={data.snapshot.categories} channels={data.snapshot.channels} /><Tree title="預期社群結構" categories={desiredCategories} channels={desiredChannels} desired /></div>
    <Card><CardTitle>資料一致性</CardTitle><div className="mt-3"><select value={resourceFilter} onChange={(event) => setResourceFilter(event.target.value)} className="rounded border border-white/10 bg-black/20 px-2 py-1 text-sm"><option value="all">所有資源</option><option value="category">分類</option><option value="text">文字頻道</option><option value="voice">語音頻道</option></select></div><div className="mt-4 space-y-2">{issues.map((issue, index) => <div key={`${issue.status}-${issue.targetKey || issue.channelId}-${index}`} className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm"><div className="font-medium text-white">{reconciliationLabels[issue.status] || issue.status} <span className="ml-2 text-xs text-discord-muted">風險：{issue.risk}</span></div><div className="mt-1 text-discord-muted">{issue.reason}</div><div className="mt-1 break-all text-xs text-discord-muted">Discord ID: {issue.channelId || '未綁定'} · Target: {issue.targetKey || '未管理項目'}</div>{issue.permissionComparison && <div className="mt-1 break-all text-xs text-discord-muted">Recorded: {issue.permissionComparison.recorded} · Observed: {issue.permissionComparison.observed}</div>}</div>)}{!issues.length && <p className="text-sm text-discord-muted">目前沒有一致性問題。</p>}</div></Card>
    <Card><CardTitle>差異清單</CardTitle><div className="mt-4 space-y-2">{actions.map((item, index) => <div key={`${item.action}-${item.channelId || item.targetKey}-${index}`} className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm"><div className="font-medium text-white">{labels[item.action] || item.action} <span className="ml-2 text-xs text-discord-muted">風險：{item.risk}</span></div><div className="mt-1 text-discord-muted">{item.reason}</div><div className="mt-1 break-all text-xs text-discord-muted">Discord ID: {item.channelId || '未綁定'} · Target: {item.targetKey || '審核項目'}</div></div>)}{!actions.length && <p className="text-sm text-discord-muted">沒有差異項目。</p>}</div></Card>
  </div>;
}
