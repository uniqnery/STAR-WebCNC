import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dashboardInteger } from '../lib/dashboardProduction';
import { compactDuration, popStateNames, popTimeline } from '../lib/popDisplay';
import type { PopData } from '../lib/popData';
import { itemKey, type ItemRow } from '../lib/productionItems';

const panel = 'min-w-0 rounded-lg border border-slate-200 bg-white p-3 sm:p-4';
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const dayTicks = ['00:00', '06:00', '12:00', '18:00', '24:00'];
const clock = (time: number) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(time);
const stateColors: Record<string, string> = {
  running: 'bg-emerald-500', idle: 'bg-amber-400', alarm_stop: 'bg-red-500',
  offline: 'bg-slate-500', unknown: 'bg-[repeating-linear-gradient(135deg,#94a3b8_0_1px,transparent_1px_4px)]',
};

export function DashboardRunHistory({ data, machines }: {
  data: PopData | null; machines: { machineId: string; name: string }[];
}) {
  const start = Date.parse(data?.periodStart ?? '');
  const end = Date.parse(data?.periodEnd ?? '');
  const available = Number.isFinite(start) && Number.isFinite(end) && end > start && data?.timeline != null;
  return <section className={panel + ' mt-3 flex min-h-0 flex-col lg:mt-0'} aria-label="오늘 설비별 가동 타임라인">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="vx-section-title font-semibold">오늘 설비별 가동 타임라인</h3>
      <div className="flex flex-wrap gap-2 text-[10px] text-slate-600">
        {Object.entries(stateColors).map(([key, color]) =>
          <span key={key} className="flex items-center gap-1"><i className={'h-2 w-2 rounded-sm ' + color} />{popStateNames[key]}</span>)}
      </div>
    </div>
    {available ? <div className="mt-2 min-h-0 flex-1 overflow-auto">
      <div className="grid grid-cols-[minmax(4rem,7rem)_minmax(0,1fr)_minmax(4rem,6rem)] items-center gap-x-2 gap-y-1.5 text-xs">
        <span /><div className="flex justify-between text-[10px] text-slate-600">{dayTicks.map(tick=><span key={tick}>{tick}</span>)}</div><span />
        {machines.map(machine => {
          const pieces = popTimeline(data?.timeline, machine.machineId, start, Math.min(end, start + dayMs));
          const seconds = data?.states?.find(row => row.machineCode === machine.machineId)?.running;
          return <div key={machine.machineId} className="contents">
            <span className="truncate" title={machine.name}>{machine.name}</span>
            <div className="relative h-3 overflow-hidden rounded bg-slate-100" aria-label={machine.name + ' 가동 이력'}>
              {pieces.map(piece => <span key={piece.start} className={'absolute inset-y-0 ' + stateColors[piece.state]}
                title={popStateNames[piece.state] + ' ' + clock(piece.start) + '–' + clock(piece.end)}
                style={{left:`${100 * (piece.start - start) / dayMs}%`, width:`${100 * (piece.end - piece.start) / dayMs}%`}} />)}
            </div>
            <span className="text-right tabular-nums">{seconds == null ? '—' : compactDuration(seconds)}</span>
          </div>;
        })}
      </div>
    </div> : <p className="mt-3 text-xs text-slate-600">{data ? '표시할 가동 구간이 없습니다.' : '가동 이력을 불러오는 중'}</p>}
  </section>;
}

export function DashboardProductTrend({ data, product }: { data: PopData | null; product?: ItemRow }) {
  const start = Date.parse(data?.periodStart ?? '');
  const end = Date.parse(data?.periodEnd ?? '');
  const counts = new Map<number, number>();
  for (const bucket of data?.productHours ?? []) {
    const at = Date.parse(bucket.hour);
    if (Number.isFinite(at) && at >= start && at <= end && itemKey(bucket) === product?.key)
      counts.set(at, (counts.get(at) ?? 0) + bucket.quantity);
  }
  const points: { at: number; quantity: number }[] = [];
  if (counts.size && end > start) {
    let quantity = 0;
    points.push({ at: start, quantity });
    for (let hour = start; hour < end; hour += hourMs) {
      quantity += counts.get(hour) ?? 0;
      points.push({ at: Math.min(hour + hourMs, end), quantity });
    }
  }

  return <section className={panel + ' flex min-h-[13rem] flex-col lg:min-h-0'} aria-label="시간대별 품목 누적 생산량">
    <h3 className="vx-section-title font-semibold">오늘 품목별 생산 추이</h3>
    {product && <p className="mt-1 truncate text-sm" title={product.name}>{product.name} · <strong>{dashboardInteger(product.quantity)}개</strong></p>}
    {points.length > 1 ? <div className="mt-2 min-h-0 flex-1">
      <ResponsiveContainer width="100%" height="100%" minHeight={125}>
        <LineChart data={points} margin={{ top: 5, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#94a3b8" strokeOpacity={.23} />
          <XAxis dataKey="at" type="number" domain={[start, end]} ticks={[start, (start + end) / 2, end]} tickFormatter={clock} tick={{ fontSize: 10 }} />
          <YAxis width={44} allowDecimals={false} tick={{ fontSize: 10 }} />
          <Tooltip labelFormatter={value=>clock(Number(value))} formatter={value=>[`${value}개`, '누적 생산량']} />
          <Line type="stepAfter" dataKey="quantity" stroke="#3978c2" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div> : <p className="mt-3 text-xs text-slate-600">{data ? '표시할 품목별 시간 이력이 없습니다.' : '생산 이력을 불러오는 중'}</p>}
  </section>;
}
