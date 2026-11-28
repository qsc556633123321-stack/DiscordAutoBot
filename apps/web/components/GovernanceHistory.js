import LoadingSkeleton from './LoadingSkeleton';
import { Card, CardDescription, CardTitle } from './ui/card';
import { buildHistorySections } from '../lib/governance.mjs';

const unavailable = '未提供';
const recordClass = 'border-t border-white/10 py-3 text-sm';
const detailClass = 'mt-1 break-all text-discord-muted';

export default function GovernanceHistory({ result }) {
  if (result.status !== 'ready') {
    return <Card>
      <CardTitle>治理歷史</CardTitle>
      {result.status === 'loading'
        ? <div className="mt-3" role="status" aria-label="載入治理歷史"><LoadingSkeleton rows={2} /></div>
        : <p role="alert" className="mt-3 text-sm text-red-200">{
          ['unauthorized', 'guild_management_required'].includes(result.error)
            ? '無法存取此伺服器的治理歷史。'
            : '無法載入治理歷史。'
        }</p>}
    </Card>;
  }

  const { plans, verifications, transactions } = buildHistorySections(result.data);
  return <Card>
    <CardTitle>治理歷史</CardTitle>
    <div className="mt-4 grid gap-5 xl:grid-cols-3">
      <section className="min-w-0">
        <h3 className="mb-2 font-medium text-white">已保存計畫</h3>
        {plans.length ? <ul>{plans.map((plan, index) => <li key={`${plan.planFingerprint}-${index}`} className={recordClass}>
          <p className="break-all">{plan.status} · 風險：{plan.risk || unavailable}</p>
          <p className={detailClass}>計畫指紋：{plan.planFingerprint || unavailable}</p>
          <p className={detailClass}>保存時間：{plan.reviewedAt || unavailable}</p>
        </li>)}</ul> : <CardDescription>沒有已保存的計畫。</CardDescription>}
      </section>
      <section className="min-w-0">
        <h3 className="mb-2 font-medium text-white">歷史驗證紀錄</h3>
        <CardDescription className="mb-3">保存時的驗證結果，不代表目前仍有效。</CardDescription>
        {verifications.length ? <ul>{verifications.map((entry, index) => <li key={`${entry.planFingerprint}-${entry.timestamp}-${index}`} className={recordClass}>
          <p>{entry.event === 'PLAN_VERIFICATION_PASSED' ? '驗證通過' : '驗證失敗'}</p>
          <p className={detailClass}>計畫指紋：{entry.planFingerprint}</p>
          <p className={detailClass}>驗證時間：{entry.timestamp}</p>
          {entry.blockers?.length > 0 && <ul aria-label="阻礙原因" className="mt-2 list-disc break-words pl-5 text-discord-muted">
            {entry.blockers.map((blocker, i) => <li key={i}>{blocker}</li>)}
          </ul>}
        </li>)}</ul> : <CardDescription>沒有已保存的驗證紀錄。</CardDescription>}
      </section>
      <section className="min-w-0">
        <h3 className="mb-2 font-medium text-white">執行交易摘要</h3>
        <CardDescription className="mb-3">完整執行收據未提供。</CardDescription>
        {transactions === null ? <CardDescription>API 未提供交易摘要。</CardDescription>
          : transactions.length ? <ul>{transactions.map((row) => <li key={row.transactionId} className={recordClass}>
            <p className="break-all">{row.status}{row.requiresReview && <strong className="ml-2 text-amber-200">需要審核</strong>}</p>
            <p className={detailClass}>交易 ID：{row.transactionId}</p>
            <p className={detailClass}>計畫指紋：{row.planFingerprint || unavailable}</p>
            <p className={detailClass}>開始時間：{row.startedAt || unavailable}</p>
            <p className={detailClass}>結束時間：{row.finishedAt || unavailable}</p>
          </li>)}</ul> : <CardDescription>沒有已保存的交易。</CardDescription>}
      </section>
    </div>
  </Card>;
}
