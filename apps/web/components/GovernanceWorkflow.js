'use client';

import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, Eye, FileText, FlaskConical, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { canonicalTargets, decisions, deletionTargets, executeGovernance, executionBody, runGovernanceAction } from '../lib/governanceWorkflow.mjs';
import { Button } from './ui/button';
import { Card, CardDescription, CardTitle } from './ui/card';
import { Input, Label, Select } from './ui/form';

const heading = 'mb-3 font-semibold text-white';
const detail = 'break-words text-sm text-discord-muted';
const section = 'min-w-0 border-t border-white/10 py-4';
const labels = { KEEP: '保留', DELETE: '列入刪除計畫', ADOPT_CANONICAL: '採用標準資源', IGNORE_GOVERNANCE: '不納入治理' };
const operationLabels = { CREATE_CATEGORY: '建立分類', CREATE_CHANNEL: '建立頻道', RENAME_RESOURCE: '改名', MOVE_RESOURCE: '移動', UPDATE_PERMISSIONS: '調整權限', REORDER_CHANNELS: '調整排序', DELETE_CHANNEL: '刪除頻道', DELETE_CATEGORY: '刪除分類' };

function Action({ icon: Icon, children, ...props }) {
  return <Button type="button" variant="secondary" className="gap-2" {...props}>
    <Icon size={16} aria-hidden="true" />{children}
  </Button>;
}

function Codes({ items }) {
  return items?.length > 0 && <ul className="mt-2 list-disc space-y-1 break-words pl-5 text-sm text-amber-200">
    {items.map((item, index) => <li key={index}>{item}</li>)}
  </ul>;
}

function Review({ preview, disabled, onDecide }) {
  const [resourceId, setResourceId] = useState('');
  const [decision, setDecision] = useState('');
  const [canonicalTargetKey, setCanonicalTargetKey] = useState('');
  const entries = preview.reviewManifest.entries;
  const row = entries.find((item) => item.resourceId === resourceId);
  const adoption = decision === 'ADOPT_CANONICAL';
  const targets = adoption && row ? canonicalTargets(preview.projectedTree, row.resourceType) : [];
  const canDecide = row && row.decisionState !== 'ORPHANED_DECISION' && !disabled;

  return <section className={section}>
    <h3 className={heading}>審核決策 <span className="text-sm font-normal text-discord-muted">{entries.length} 筆</span></h3>
    {entries.length === 0 ? <p className={detail}>沒有需要審核的資源。</p> : <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (canDecide && decision && (!adoption || targets.some(({ key }) => key === canonicalTargetKey))) {
        onDecide({ resourceId, decision, canonicalTargetKey });
      }
    }}>
      <Label htmlFor="governance-resource">審核資源</Label>
      <Select id="governance-resource" value={resourceId} disabled={disabled && !row && !entries.length} onChange={(event) => {
        setResourceId(event.target.value); setDecision(''); setCanonicalTargetKey('');
      }}>
        <option value="">選擇資源</option>
        {entries.map((item) => <option key={item.resourceId} value={item.resourceId}>{item.resourceName} · {item.resourceId} · {item.decisionState}</option>)}
      </Select>
      {row && <div className={detail}>
        <p>{row.resourceType} · {row.decisionState} · {row.reason}</p>
        {row.parentName && <p>分類：{row.parentName}</p>}
        {row.canonicalTargetKey && <p>目前目標：{row.canonicalTargetKey}</p>}
        {row.decisionState === 'ORPHANED_DECISION' && <p>資源已不存在；網頁不支援重設此決策。</p>}
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="governance-decision">決策</Label><Select id="governance-decision" value={decision} disabled={!canDecide}
          onChange={(event) => { setDecision(event.target.value); setCanonicalTargetKey(''); }}>
          <option value="">選擇決策</option>
          {decisions.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
        </Select></div>
        {adoption && <div><Label htmlFor="governance-target">標準資源</Label><Select id="governance-target" value={canonicalTargetKey} disabled={!canDecide}
          onChange={(event) => setCanonicalTargetKey(event.target.value)}>
          <option value="">{targets.length ? '選擇目標' : '沒有相容的目標'}</option>
          {targets.map(({ key, displayName }) => <option key={key} value={key}>{displayName} · {key}</option>)}
        </Select></div>}
      </div>
      <Button type="submit" disabled={!canDecide || !decision || (adoption && !canonicalTargetKey)}>保存決策</Button>
    </form>}
  </section>;
}

function Plan({ plan }) {
  return <div className="mt-3 space-y-2">
    <p className={detail}>{plan.status} · {plan.operations.length} 項操作</p>
    <p className={`${detail} break-all`}>計畫指紋：{plan.planFingerprint}</p>
    <Codes items={plan.blockedReasons} />
    {plan.operations.length > 0 && <details className={detail}>
      <summary className="cursor-pointer">計畫操作</summary>
      <ul className="mt-2 divide-y divide-white/10">{plan.operations.map((op) => <li key={op.operationId} className="py-2">
        <span className="font-medium text-white">{operationLabels[op.type] || op.type}</span>{op.type !== 'REORDER_CHANNELS' && ` · ${op.currentSnapshot?.name || op.expectedSnapshot?.name || op.resourceId || op.canonicalTargetKey}`}
        <p className="break-all text-xs">{op.operationId}</p>
        {op.type === 'RENAME_RESOURCE' && <p>新名稱：{op.expectedSnapshot?.name}</p>}
        {op.type === 'MOVE_RESOURCE' && <p className="break-all">目的分類：{op.expectedSnapshot?.parentCanonicalKey || '無'}</p>}
        {op.ordering?.groups?.map((group) => <p key={`${group.parentKey}-${group.type}`} className="break-all">{group.parentKey || '根目錄'}：{group.members.map(({ key }) => key).join(' → ')}</p>)}
        {op.permission?.principalBindings?.length > 0 && <details>
          <summary className="cursor-pointer">權限規則與身分</summary>
          <ul>{op.permission.principalBindings.map(({ roleKey, id }) => {
            const rule = op.permission.overwrites.find((entry) => entry.roleKey === roleKey);
            return <li key={id} className="break-all">{roleKey} · {id} · 允許：{rule?.allow?.join(', ') || '無'} · 拒絕：{rule?.deny?.join(', ') || '無'}</li>;
          })}</ul>
        </details>}
      </li>)}</ul>
    </details>}
  </div>;
}

function Receipt({ receipt }) {
  return <div className="mt-3 space-y-2">
    <p className="break-all text-sm font-semibold">{receipt.status} · {receipt.transactionId}</p>
    {receipt.planFingerprint && <p className={`${detail} break-all`}>計畫指紋：{receipt.planFingerprint}</p>}
    {receipt.startedAt && <p className={detail}>開始：{receipt.startedAt}</p>}
    {receipt.finishedAt && <p className={detail}>結束：{receipt.finishedAt}</p>}
    {receipt.verificationCode && <p className={detail}>最終檢查：{receipt.verificationCode}</p>}
    {receipt.pendingOperationId && <p className="break-all text-sm text-amber-200">待確認操作：{receipt.pendingOperationId}</p>}
    {Array.isArray(receipt.irreversibleOperationsCompleted) && receipt.irreversibleOperationsCompleted.length > 0 && <div>
      <p className={detail}>已完成的不可逆操作</p><Codes items={receipt.irreversibleOperationsCompleted} />
    </div>}
    {[['操作結果', receipt.operationResults], ['回復結果', receipt.rollbackResults]].map(([title, rows]) => <div key={title} className={detail}>
      <p className="font-medium text-white">{title}</p>
      {!Array.isArray(rows) ? <p>未提供</p> : rows.length === 0 ? <p>無紀錄</p> : <ul className="mt-1 divide-y divide-white/10">
        {rows.map((row, index) => <li key={index} className="break-all py-1">{row.operationId || '未提供'} · {row.state}{row.failure ? ` · ${row.failure}` : ''}</li>)}
      </ul>}
    </div>)}
  </div>;
}

export default function GovernanceWorkflow({ guildId, onHistoryChanged, transactionId }) {
  const activeRequest = useRef(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [readOnly, setReadOnly] = useState(true);
  const [preview, setPreview] = useState(null);
  const [reconciliationPlan, setReconciliationPlan] = useState(null);
  const [plan, setPlan] = useState(null);
  const [verification, setVerification] = useState(null);
  const [simulation, setSimulation] = useState(null);
  const [approval, setApproval] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [outcome, setOutcome] = useState(null);
  const [receiptId, setReceiptId] = useState('');
  const [receipt, setReceipt] = useState(null);
  useEffect(() => () => activeRequest.current?.abort(), []);

  const deletions = deletionTargets(plan);
  const readyPlan = plan?.status === 'READY_FOR_EXECUTION_REVIEW' && plan.operations.length > 0 && !plan.blockedReasons.length;
  const verified = readyPlan && verification?.status === 'VALID' && verification.planFingerprint === plan.planFingerprint && !verification.blockers.length;
  const simulated = readyPlan && simulation?.status === 'VALID' && simulation.planFingerprint === plan.planFingerprint;
  const body = executionBody(plan, verification, approval, confirmation, deleteConfirmation);
  const writesDisabled = Boolean(busy) || readOnly;

  function clearApproval() {
    setApproval(null); setConfirmation(''); setDeleteConfirmation('');
  }

  async function perform(action, input) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(action); setError(null);
    if (action !== 'receipt') setReconciliationPlan(null);
    clearApproval();
    if (['inspect', 'reconcile', 'decide', 'compile', 'verify', 'execute'].includes(action)) setVerification(null);
    if (['inspect', 'reconcile', 'decide', 'compile', 'execute', 'dry-run'].includes(action)) setSimulation(null);
    if (['inspect', 'decide', 'reconcile', 'compile'].includes(action)) setPlan(null);
    if (['inspect', 'decide', 'reconcile'].includes(action)) setPreview(null);
    if (action === 'receipt') setReceipt(null);
    if (action === 'execute') setOutcome(null);

    try {
      const result = action === 'execute'
        ? await executeGovernance(apiFetch, guildId, plan.planFingerprint, body, controller.signal)
        : await runGovernanceAction(apiFetch, guildId, action, input, controller.signal);
      if (controller.signal.aborted) return;
      if (action === 'execute') {
        setOutcome(result);
        if (result.transactionId) { setReceiptId(result.transactionId); setReceipt(null); }
      }
      if (['inspect', 'decide', 'compile', 'verify', 'approval', 'reconcile', 'execute'].includes(action)) onHistoryChanged();
      if (!result.ok) {
        if (result.error === 'dashboard_read_only') setReadOnly(true);
        if (result.error === 'governance_plan_changed' || action === 'execute') setPlan(null);
        if (action !== 'execute') setError({ ...result, action });
        return;
      }
      if (result.preview) setPreview(result.preview);
      if (action === 'reconcile') setReconciliationPlan(result.reconciliationPlan);
      if (action === 'inspect' || action === 'reconcile') {
        setPlan(result.activePlan ?? null);
        setReadOnly(result.readOnly === true);
      }
      if (action === 'compile') setPlan(result.plan);
      if (action === 'verify') setVerification(result.verification);
      if (action === 'dry-run') setSimulation(result.simulation);
      if (action === 'receipt') { setReceiptId(input.transactionId); setReceipt(result.receipt); }
      if (action === 'approval') setApproval(result);
      if (action === 'execute') setPlan(null);
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  useEffect(() => {
    if (transactionId) {
      setReceiptId(transactionId.id);
      setReceipt(null);
    }
  }, [transactionId]);

  const errorMessage = error?.error === 'dashboard_read_only' ? '控制台目前為唯讀模式。'
    : error?.action === 'dry-run' && ['invalid_governance_action', 'dry_run_unavailable', 'governance_dry_run_unavailable'].includes(error.error)
      ? 'API 尚未提供模擬結果。'
      : '無法完成治理操作。';

  return <Card className="min-w-0" id="governance-workflow">
    <CardTitle>治理工作流程</CardTitle>
    <div className="my-4 flex flex-wrap gap-2">
      <Action icon={Eye} disabled={Boolean(busy)} onClick={() => perform('inspect')}>讀取審核</Action>
      <Action icon={RefreshCw} disabled={Boolean(busy)} onClick={() => perform('reconcile')}>重新比對</Action>
    </div>
    {busy && <p role="status" className="mb-3 text-sm text-discord-muted">處理中…</p>}
    {readOnly && <p className="mb-3 text-sm text-amber-200">唯讀模式</p>}
    {error && <p role="alert" className="mb-3 break-all text-sm text-red-200">{errorMessage} ({error.code || error.error})</p>}
    {preview && <Review preview={preview} disabled={writesDisabled} onDecide={(input) => perform('decide', input)} />}
    {preview?.summary && <section className={section}>
      <h3 className={heading}>最新結構比對</h3>
      <dl className="grid gap-2 sm:grid-cols-2">{Object.entries(preview.summary).filter(([, value]) => Number.isFinite(value)).map(([label, value]) =>
        <div key={label} className={detail}><dt>{label}</dt><dd className="text-white">{value}</dd></div>)}
      </dl>
    </section>}
    {reconciliationPlan && <section className={section}>
      <h3 className={heading}>執行後剩餘差異</h3>
      <Plan plan={reconciliationPlan} />
    </section>}
    <section className={section}>
      <h3 className={heading}>計畫與驗證</h3>
      <div className="flex flex-wrap gap-2">
        <Action icon={FileText} disabled={!preview || writesDisabled} onClick={() => perform('compile')}>編譯計畫</Action>
        <Action icon={ShieldCheck} disabled={!readyPlan || writesDisabled} onClick={() => perform('verify', { planFingerprint: plan.planFingerprint })}>重新驗證</Action>
        <Action icon={FlaskConical} disabled={!readyPlan || Boolean(busy)} onClick={() => perform('dry-run', { planFingerprint: plan.planFingerprint })}>模擬執行</Action>
      </div>
      {plan ? <Plan plan={plan} /> : <CardDescription>未載入計畫。</CardDescription>}
      {verification && <div role="status" className="mt-3 text-sm">
        {verification.status === 'VALID' && !verification.blockers.length ? '目前有效計畫的驗證通過。' : '驗證未通過。'}
        <Codes items={verification.blockers} />
      </div>}
      {simulation && <details open className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium">API 模擬結果</summary>
        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs text-discord-muted">{JSON.stringify(simulation, null, 2)}</pre>
      </details>}
    </section>
    <section className={section}>
      <h3 className={heading}>確認與執行</h3>
      <Action icon={ClipboardCheck} disabled={!verified || !simulated || writesDisabled} onClick={() => perform('approval', {
        planFingerprint: plan.planFingerprint, hasDeletions: deletions.length > 0
      })}>取得確認碼</Action>
      {deletions.length > 0 && <div className="mt-3 text-sm text-amber-200">
        <p className="flex items-center gap-2"><TriangleAlert size={16} aria-hidden="true" />{deletions.length} 項不可逆刪除</p>
        <Codes items={deletions.map((op) => `${op.currentSnapshot?.name || op.type} · ${op.resourceId || op.canonicalTargetKey}`)} />
      </div>}
      {approval && <form className="mt-3 space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (body && !writesDisabled) perform('execute');
      }}>
        <div><Label htmlFor="governance-confirmation">執行確認碼：{approval.confirmation}</Label>
          <Input id="governance-confirmation" autoComplete="off" spellCheck={false} maxLength={128} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></div>
        {deletions.length > 0 && <div><Label htmlFor="governance-delete-confirmation">刪除確認碼：{approval.deleteConfirmation}</Label>
          <Input id="governance-delete-confirmation" autoComplete="off" spellCheck={false} maxLength={128} value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} /></div>}
        <Button type="submit" variant="destructive" disabled={!body || writesDisabled}>執行 Discord 變更</Button>
      </form>}
      {outcome && <div role={outcome.ok ? 'status' : 'alert'} className={`mt-3 space-y-1 break-all text-sm ${outcome.ok ? 'text-emerald-200' : 'text-amber-200'}`}>
        <p>{outcome.status || '執行結果未確認'}</p>
        {(!outcome.ok || outcome.code) && <p>{outcome.code || outcome.error} · 請先檢查交易紀錄，再決定是否重試。</p>}
        {outcome.transactionId && <p>交易 ID：{outcome.transactionId}</p>}
      </div>}
    </section>
    <section className={`${section} pb-0`}>
      <h3 className={heading}>交易收據</h3>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (receiptId.trim()) perform('receipt', { transactionId: receiptId.trim() });
      }}>
        <div className="min-w-0 flex-1 basis-48"><Label htmlFor="governance-receipt">交易 ID</Label>
          <Input id="governance-receipt" maxLength={128} value={receiptId} onChange={(event) => { setReceiptId(event.target.value); setReceipt(null); }} /></div>
        <Button type="submit" variant="secondary" disabled={Boolean(busy) || !receiptId.trim()}>查閱收據</Button>
      </form>
      {receipt && <Receipt receipt={receipt} />}
    </section>
  </Card>;
}
