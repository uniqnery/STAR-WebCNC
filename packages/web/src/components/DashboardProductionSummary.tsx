import { getStatusColorHex } from '../lib/machineUtils';
import type { MachineStatsSummary } from '../lib/types';
import type { PopData } from '../lib/popData';
import { compactDuration } from '../lib/popDisplay';

// 화면 글자는 그대로 두고 숫자와 단위만 나눠 감싼다. 바이올렛 모드가 단위를 작게 그린다.
function NumberWithUnits({ text }: { text: string }) {
  return <>{text.split(/(\d[\d.,]*)/).filter(Boolean).map((part, index) =>
    <span key={index} className={/^\d/.test(part) ? 'vx-num' : 'vx-unit'}>{part}</span>)}</>;
}

export function DashboardProductionSummary({ data, stats, updatedAt, error }: {
  data: PopData | null; stats: MachineStatsSummary; updatedAt: number | null; error: boolean;
}) {
  const seconds = data?.states?.reduce((sum, row) => sum + row.running, 0);
  const elapsed = (Date.parse(data?.periodEnd ?? '') - Date.parse(data?.periodStart ?? '')) / 1000;
  const rate = seconds != null && Number.isFinite(elapsed) && elapsed > 0 && stats.total > 0
    ? (100 * seconds / (elapsed * stats.total)).toFixed(1) + '%' : '—';

  const states = [
    ['running', '가동 중'], ['idle', '대기'], ['alarm', '알람'], ['offline', '오프라인'],
  ] as const;
  let end = 0;
  const stops = states.flatMap(([status]) => {
    if (!stats[status]) return [];
    const start = end;
    end += stats[status];
    return [`${getStatusColorHex(status)} ${100 * start / stats.total}% ${100 * end / stats.total}%`];
  });
  const ring = stops.length ? `conic-gradient(${stops.join(', ')})` : undefined;

  return <section aria-label="설비 가동 요약" className="vx-kpis mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
    <div className="col-span-2 rounded-lg border border-slate-200 bg-white p-3 sm:col-span-1">
      <p className="vx-kpi-title text-xs text-slate-600">현재 설비 가동 대수</p>
      <div className="mt-2 flex items-center gap-3">
        <div className="grid h-[5.5rem] w-[5.5rem] shrink-0 place-items-center rounded-full bg-slate-200 p-1.5 dark:bg-slate-700" style={{ backgroundImage: ring }}>
          <div className="grid h-full w-full place-items-center rounded-full bg-white text-sm font-semibold tabular-nums dark:bg-slate-900">
            <span className="vx-ring-value">{stats.running}/{stats.total}</span>
          </div>
        </div>
        <ul className="grid flex-1 grid-cols-1 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
          {states.map(([status, label]) => (
            <li key={status} className="flex items-center gap-1 whitespace-nowrap">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: getStatusColorHex(status) }} />
              {label} <strong className="tabular-nums">{stats[status]}</strong>
            </li>
          ))}
        </ul>
      </div>
    </div>
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="vx-kpi-title text-xs text-slate-600">오늘 가동률</p>
      <p className="vx-kpi-value mt-1 text-xl font-semibold tabular-nums"><NumberWithUnits text={rate} /></p>
      <p className="vx-kpi-note text-xs text-slate-600">전체 설비 · 자정 이후 경과 기준</p>
    </div>
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="vx-kpi-title text-xs text-slate-600">오늘 누적 가동</p>
      <p className="vx-kpi-value mt-1 text-xl font-semibold"><NumberWithUnits text={seconds == null ? '—' : compactDuration(seconds)} /></p>
      <p className="vx-kpi-note text-xs text-slate-600">{error ? '마지막 집계 · 갱신 확인 중' : updatedAt
        ? new Date(updatedAt).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) + ' 집계'
        : '집계 확인 중'}</p>
    </div>
  </section>;
}
