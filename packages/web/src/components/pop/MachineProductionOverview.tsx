import type { PopData } from '../../lib/popData';
import { compactDuration, popTimeline } from '../../lib/popDisplay';
import { dashboardInteger } from '../../lib/dashboardProduction';
import type { ItemRow } from '../../lib/productionItems';

const dayMs = 86_400_000;
const labels = { running: '가동 중', idle: '대기 중', alarm_stop: '알람 정지', offline: '오프라인' } as const;
const colors: Record<string, string> = { running: 'bg-emerald-500', idle: 'bg-yellow-400', alarm_stop: 'bg-red-500',
  offline: 'bg-slate-500', unknown: 'bg-[repeating-linear-gradient(135deg,#cbd5e1_0_2px,transparent_2px_5px)]' };
const clock = (at: number) => new Date(at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const date = (at: number) => new Date(at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
const duration = (seconds: number) => compactDuration(seconds);
const percent = (seconds: number, elapsed: number) => elapsed > 0 ? (100 * seconds / elapsed).toFixed(1) + '%' : '—';

export function MachineRunTimeline({ data, machineId }: { data: PopData | null; machineId: string }) {
  const start = Date.parse(data?.periodStart ?? '');
  const end = Date.parse(data?.periodEnd ?? '');
  if (!data || !Number.isFinite(start) || !Number.isFinite(end) || end < start)
    return <p className="py-2 text-sm text-slate-600">가동 이력을 불러오는 중</p>;
  const state = data.states?.find(row => row.machineCode === machineId);
  const pieces = popTimeline(data.timeline ?? data.segments, machineId, start, end);
  const elapsed = (end - start) / 1000;
  const days = Array.from({ length: Math.min(30, Math.ceil((end - start) / dayMs)) }, (_, i) => start + i * dayMs);
  const unknown = state?.unknown ?? elapsed;

  return <section aria-label="가동 시간" className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
    <h3 className="vx-section-title font-semibold">가동 타임라인</h3>
    <p className="mt-1 text-xs text-slate-600">기준 {duration(elapsed)} 경과 · 한국 시간</p>
    <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_13rem]">
      <div className="min-w-0">
        <div className="ml-12 flex justify-between text-[10px] text-slate-600" aria-hidden="true">
          {['00:00', '06:00', '12:00', '18:00', '24:00'].map(hour => <span key={hour}>{hour}</span>)}
        </div>
        <div className="mt-2 max-h-96 space-y-1 overflow-y-auto">
          {days.map(day => <div key={day} className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-xs text-slate-600">{date(day)}</span>
            <div className="relative h-4 flex-1 overflow-hidden rounded border border-slate-200 bg-slate-50">
              {pieces.filter(piece => piece.start < day + dayMs && piece.end > day).map(piece => {
                const from = Math.max(day, piece.start), to = Math.min(day + dayMs, piece.end);
                const label = labels[piece.state as keyof typeof labels] ?? '기록 없음';
                const title = `${label} ${clock(from)}–${clock(to)}`;
                return <span key={from} title={title} aria-label={title} className={`absolute inset-y-0 ${colors[piece.state] ?? colors.unknown}`}
                  style={{ left: `${(from - day) / dayMs * 100}%`, width: `${(to - from) / dayMs * 100}%` }} />;
              })}
            </div>
          </div>)}
        </div>
        <p className="mt-2 text-xs text-slate-600">사선은 기록 없음 · 오른쪽 빈 영역은 아직 지나지 않은 시간</p>
      </div>
      <dl className="space-y-1 text-sm">
        {Object.entries(labels).map(([key, label]) => {
          const seconds = state?.[key as keyof typeof labels] ?? 0;
          const offlineUnmeasured = key === 'offline' && seconds === 0 && unknown > 0;
          return <div key={key} className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
            <dt className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${colors[key]}`} />{label}</dt>
            <dd className="text-xs text-slate-600">{offlineUnmeasured ? "확인 불가" : duration(seconds)}</dd><dd className="min-w-12 text-right font-semibold tabular-nums">{offlineUnmeasured ? "—" : percent(seconds, elapsed)}</dd>
          </div>;
        })}
        {unknown > 0 && <div className="flex justify-between gap-2 border-t border-slate-200 pt-1 text-xs text-slate-600">
          <dt>기록 없음</dt><dd>{duration(unknown)} · {percent(unknown, elapsed)}</dd>
        </div>}
      </dl>
    </div>
  </section>;
}

export function ProductionItemTable({ rows, today = false, loaded = true, selectedKey, onSelect }: { rows: ItemRow[]; today?: boolean; loaded?: boolean; selectedKey?: string; onSelect?: (key: string) => void }) {
  return <section className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
    <h3 className="vx-section-title font-semibold">품목별 생산 현황</h3>
    <div className={`mt-2 overflow-auto ${onSelect ? 'min-h-0 flex-1' : today ? 'max-h-44' : ''}`}>
      <table className="w-full text-left text-xs sm:text-sm">
        <thead><tr className="text-slate-600"><th scope="col" className="py-1">품목</th>
          <th scope="col" className="py-1">생산 설비</th>
          <th scope="col" className="py-1 text-right">{today ? '오늘 생산량' : '기간 생산량'}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map(row => <tr key={row.key}>
            <th scope="row" className="py-2 pr-2 font-medium">{onSelect ? <button type="button" className="text-left underline-offset-2 hover:underline aria-pressed:font-bold"
                aria-pressed={row.key === selectedKey} onClick={()=>onSelect(row.key)}>{row.name}</button> : row.name}
              <span className="block text-xs font-normal text-slate-600">{[row.code, [...row.programs].join(', ')].filter(Boolean).join(' · ')}</span>
            </th>
            <td className="py-2 pr-2">{[...row.machines].join(" · ") || "—"}</td>
            <td className="whitespace-nowrap py-2 text-right font-semibold tabular-nums">{dashboardInteger(row.quantity) + '개'}</td>
          </tr>)}
        </tbody>
      </table>
      {!rows.length && <p className="vx-empty py-3 text-center text-sm text-slate-600">{loaded ? '생산 기록이 없습니다.' : '생산 실적을 불러오는 중'}</p>}
    </div>
  </section>;
}
