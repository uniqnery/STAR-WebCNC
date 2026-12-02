import type { PopData } from '../lib/popData';
import { compactDuration } from '../lib/popDisplay';
import { dashboardInteger } from '../lib/dashboardProduction';

export function DashboardProductionSummary({ data, running, total, updatedAt, error }: {
  data: PopData | null; running: number; total: number; updatedAt: number | null; error: boolean;
}) {
  const quantity = data?.stats.reduce((sum, row) => sum + row.totalParts, 0);
  const seconds = data?.states?.reduce((sum, row) => sum + row.running, 0);
  const chart = data?.chart ?? [], peak = Math.max(1, ...chart.map(row => row.production));
  return <section aria-label="오늘 생산 요약" className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4 lg:shrink-0">
    <div className="relative col-span-2 overflow-hidden rounded-2xl bg-slate-900 dark:bg-slate-950 px-5 py-4 text-white border border-slate-700/40">
      <div className="flex items-start justify-between gap-3">
        <div><p className="text-xs text-slate-400">오늘 생산량</p><p className="mt-2 text-4xl font-semibold tracking-tight tabular-nums">{dashboardInteger(quantity)}<span className="ml-2 text-sm font-normal text-slate-400">개</span></p></div>
        <div aria-hidden="true" className="flex h-16 w-28 sm:w-40 shrink-0 items-end gap-1 mt-2">{chart.map((row, i) => <span key={i} className={`flex-1 rounded-t-sm ${row.production > 0 ? 'bg-blue-400/80' : 'bg-slate-700'}`} style={{ height: `${Math.max(3, row.production / peak * 60)}px` }} />)}</div>
      </div>
      <p className="mt-3 text-[11px] text-slate-400">{error ? data ? '실적 갱신 지연 · 마지막 집계 표시' : '실적 연결 확인 중' : updatedAt ? `한국시간 오늘 · ${new Date(updatedAt).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false })} 집계` : '생산 실적 확인 중'}</p>
      {data && <p className="mt-1 text-[10px] text-slate-500">추정·보정 포함{(data.reviewQuantity ?? 0) !== 0 ? ` · 확인 필요 ${dashboardInteger(data.reviewQuantity)}개 제외` : ''}</p>}
    </div>
    <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
      <p className="text-xs text-gray-500 dark:text-gray-400">현재 가동 설비</p>
      <p className="mt-3 text-3xl font-semibold tabular-nums tracking-tight text-emerald-600 dark:text-emerald-400">{running}<span className="ml-1 text-sm font-normal text-gray-400">/ {total}대</span></p>
      <div className="mt-4 h-1 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden"><div className="h-full bg-emerald-500 rounded-full" style={{ width: `${total ? running / total * 100 : 0}%` }} /></div>
    </div>
    <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
      <p className="text-xs text-gray-500 dark:text-gray-400">오늘 누적 가동</p>
      <p className="mt-3 text-xl sm:text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">{seconds == null ? '—' : compactDuration(seconds)}</p>
      <p className="mt-3 text-[11px] text-gray-400">전체 설비 가동시간 합계</p>
    </div>
  </section>;
}
