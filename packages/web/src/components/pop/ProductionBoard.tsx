import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useEffect, useMemo, useState } from 'react';
import type { PopData } from '../../lib/popData';
import { compactDuration, freshPopState, popPeriodStart, popRangeName, popStateNames, popTimeline, summarizePopProducts, type PopRange, type TimelinePiece } from '../../lib/popDisplay';

const colors: Record<string, string> = { running: 'bg-emerald-500', idle: 'bg-slate-400', alarm_stop: 'bg-rose-500', unknown: 'bg-amber-400' };
const badges: Record<string, string> = { running: 'bg-emerald-50 text-emerald-700', idle: 'bg-slate-100 text-slate-600', alarm_stop: 'bg-rose-50 text-rose-700', unknown: 'bg-amber-50 text-amber-700' };
const integer = (value: number) => Math.trunc(value).toLocaleString('ko-KR');
const clock = (value: number, dates = false) => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', ...(dates ? { month: 'numeric', day: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false });
const panel = 'rounded-lg border border-slate-200 bg-white';

export function ProductionBoard({ data, range, updatedAt, onSelectMachine }: { data: PopData | null; range: PopRange; updatedAt: string; onSelectMachine: (id: string) => void }) {
  const [now, setNow] = useState(Date.now);
  const [selected, setSelected] = useState<{ machine: string; piece: TimelinePiece } | null>(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(timer); }, []);
  useEffect(() => { setSelected(null); }, [range, data?.stats.map(s => s.machineId).join(',')]);
  const products = useMemo(() => summarizePopProducts(data?.products ?? []), [data?.products]);
  const end = Date.parse(updatedAt) || now, start = popPeriodStart(range, end), span = Math.max(1, end - start);
  const latest = data?.latest ?? [], stats = data?.stats ?? [], states = data?.states ?? [];
  const priority: Record<string, number> = { alarm_stop: 0, unknown: 1, running: 2, idle: 3 };
  const orderedStats = [...stats].sort((a, b) => priority[freshPopState(latest.find(l => l.machineCode === a.machineId), now)] - priority[freshPopState(latest.find(l => l.machineCode === b.machineId), now)] || a.machineId.localeCompare(b.machineId, undefined, { numeric: true }));
  const running = stats.filter(s => freshPopState(latest.find(l => l.machineCode === s.machineId), now) === 'running').length;
  const total = stats.reduce((n, s) => n + s.totalParts, 0);
  const reviewMachines = orderedStats.filter(machine => {
    const state = freshPopState(latest.find(item => item.machineCode === machine.machineId), now);
    return state === 'alarm_stop' || state === 'unknown';
  });
  let cumulative = 0;
  const trend = data?.chart.map(point => ({ date: point.date, total: cumulative += point.production })) ?? [];
  const estimated = stats.reduce((n, machine) => n + (machine.estimatedParts ?? 0), 0);
  const corrected = stats.reduce((n, machine) => n + (machine.correctedParts ?? 0), 0);
  return <div className="space-y-3 text-[color:var(--operator-ink)]">
    <section aria-label="생산 요약" className="grid grid-cols-3 gap-2 sm:gap-3">
      <Metric label={`${popRangeName[range]} 생산량`} value={data ? integer(total) : '—'} suffix="개" detail="추정·보정 포함" />
      <Metric label="가동 설비" value={data ? String(running) : '—'} suffix={data ? `/ ${stats.length}대` : ''} detail="최근 수집 상태" />
      <Metric label="확인 필요" value={data ? String(reviewMachines.length) : '—'} suffix="대" detail="알람 정지·상태 확인 불가" warning={reviewMachines.length > 0} />
    </section>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      <section className={`${panel} p-3 sm:p-4`} aria-label="설비별 작업 진행">
        <h2 className="vx-section-title font-semibold">설비별 작업 진행</h2>
        <p className="mt-1 text-xs text-slate-600">현재 CNC 카운트 / 프리셋</p>
        <div className="mt-2 divide-y divide-slate-100">
          {!orderedStats.length && <p className="py-4 text-sm text-slate-600">{data ? '등록된 설비가 없습니다.' : '설비 정보를 불러오는 중'}</p>}
          {orderedStats.map(machine => {
            const last = latest.find(item => item.machineCode === machine.machineId);
            const percent = last?.count != null && last.count >= 0 && last.preset != null && last.preset > 0 ? Math.round(last.count / last.preset * 100) : null;
            return <div key={machine.machineId} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs sm:text-sm">
                <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => onSelectMachine(machine.machineId)}>{machine.machineName}</button>
                <span className="tabular-nums text-slate-700">{last?.count == null ? '—' : integer(last.count)} / {last?.preset == null ? '—' : integer(last.preset)}{percent != null && ` · ${percent}%`}</span>
              </div>
              {percent != null && <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[var(--operator-accent)]" style={{ width: `${Math.min(100, percent)}%` }} /></div>}
            </div>;
          })}
        </div>
      </section>
      <section className={`${panel} p-3 sm:p-4`} aria-label="누적 생산량">
        <h2 className="vx-section-title font-semibold">누적 생산량</h2>
        <p className="mt-1 text-xs text-slate-600">{range === 'today' ? '시간대별' : '일별'} 생산 실적 · 개</p>
        {trend.length ? <div className="mt-2 h-36 min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={trend} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="date" minTickGap={20} tick={{ fontSize: 10, fill: 'var(--chart-label)' }} tickLine={false} />
              <YAxis width={40} tickCount={4} tick={{ fontSize: 10, fill: 'var(--chart-label)' }} tickLine={false} />
              <Tooltip contentStyle={{ backgroundColor: "var(--chart-tooltip)", color: "var(--operator-ink)", borderColor: "var(--chart-grid)" }} itemStyle={{ color: "var(--operator-ink)" }} formatter={(value: number) => [`${integer(value)}개`, '누적 생산량']} />
              <Line type="linear" dataKey="total" stroke="var(--operator-accent)" strokeWidth={2} dot={trend.length === 1} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div> : <p className="py-6 text-center text-sm text-slate-600">{data ? '기간 내 집계가 없습니다.' : '실적을 불러오는 중'}</p>}
      </section>
    </div>
    <section className={`${panel} px-3 py-2 sm:px-4`} aria-label="설비별 생산 현황">
      <h2 className="vx-section-title pt-1 font-semibold">설비별 생산 현황</h2>
      <table className="mt-1 w-full text-left text-xs sm:text-sm">
        <thead className="text-slate-600"><tr><th scope="col" className="py-2">설비</th><th scope="col">상태</th><th scope="col" className="hidden sm:table-cell">프로그램</th><th scope="col" className="text-right">실적</th><th scope="col" className="text-right">가동률</th></tr></thead>
        <tbody className="divide-y divide-slate-100 border-t border-slate-200">
          {orderedStats.map(machine => {
            const last = latest.find(item => item.machineCode === machine.machineId);
            const state = freshPopState(last, now);
            const time = states.find(item => item.machineCode === machine.machineId);
            const observed = time ? time.running + time.idle + time.alarm_stop : 0;
            return <tr key={machine.machineId}>
              <th scope="row" className="py-2 pr-2"><button type="button" onClick={() => onSelectMachine(machine.machineId)} className="text-left font-semibold underline-offset-2 hover:underline">{machine.machineName}</button></th>
              <td className={state === 'alarm_stop' ? 'font-semibold text-rose-700' : state === 'unknown' ? 'text-amber-800' : 'text-slate-700'}>{popStateNames[state]}</td>
              <td className="hidden font-mono sm:table-cell">{last?.programNo || '—'}</td>
              <td className="text-right tabular-nums">{integer(machine.totalParts)}개</td>
              <td className="text-right tabular-nums">{observed > 0 && time ? `${Math.round(time.running / observed * 100)}%` : '—'}</td>
            </tr>;
          })}
          {!orderedStats.length && <tr><td colSpan={5} className="vx-empty py-3 text-center text-slate-600">표시할 설비가 없습니다.</td></tr>}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-slate-600">가동률은 상태가 확인된 시간 기준</p>
    </section>
    <details>
      <summary className="cursor-pointer py-2 text-sm font-medium">가동 시간과 제품별 상세</summary>
    <section className={`${panel} overflow-hidden`} aria-label="설비별 생산 흐름">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5 border-b">
        <div><h2 className="font-semibold text-lg">설비별 생산 흐름</h2><p className="text-xs text-slate-500 mt-1">{popRangeName[range]} · 한국시간 · 최근 200개 구간</p></div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">{Object.keys(colors).map(key => <span key={key} className="inline-flex items-center gap-1.5"><i className={`h-2 w-2 rounded-full ${colors[key]}`} />{popStateNames[key]}</span>)}<span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 bg-slate-200" />구간 기록 없음</span></div>
      </div>
      <div className="divide-y divide-slate-100">
        {!data && <div className="p-8 text-sm text-slate-600 text-center">생산 흐름을 불러오는 중...</div>}
        {data && !stats.length && <div className="vx-empty p-8 text-sm text-slate-600 text-center">등록된 설비가 없습니다.</div>}
        {orderedStats.map(machine => {
          const last = latest.find(l => l.machineCode === machine.machineId), state = freshPopState(last, now);
          const recent = [...(data?.products ?? [])].filter(p => p.machineId === machine.machineId).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))[0];
          const duration = states.find(s => s.machineCode === machine.machineId);
          const hasCount = last?.count != null && last.preset != null && last.count >= 0 && last.preset > 0;
          const progress = hasCount ? Math.min(100, Math.max(0, last.count! / last.preset! * 100)) : null;
          const pieces = popTimeline(data?.segments, machine.machineId, start, end);
          return <article key={machine.machineId} aria-label={`${machine.machineName} 생산 흐름`} className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><button onClick={() => onSelectMachine(machine.machineId)} className="text-base font-semibold text-left hover:text-blue-500">{machine.machineName}</button>
                <div className="mt-1 flex flex-wrap items-center gap-2"><span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${badges[state]}`}><i className={`h-1.5 w-1.5 rounded-full ${colors[state]}`} />{popStateNames[state]}</span><span className="text-xs text-slate-600 font-mono">{last?.programNo || '프로그램 미확인'}</span></div>
              </div>
              <div className="text-right shrink-0"><div className="text-2xl font-semibold tabular-nums tracking-tight">{integer(machine.totalParts)}<span className="ml-1 text-xs font-normal text-slate-600">개</span></div><span className="text-xs text-slate-600">{popRangeName[range]} 실적</span></div>
            </div>
            <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-6">
              <div className="min-w-0"><p className="text-[11px] text-slate-600">최근 생산 항목</p><p className="mt-1 font-medium truncate" title={recent?.productionName}>{recent?.productionName || '생산 실적 없음'}</p>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs"><span className="text-slate-500">CNC 카운트 / 프리셋</span><span className="tabular-nums">{last?.count == null ? '—' : integer(last.count)} / {last?.preset == null ? '—' : integer(last.preset)}</span></div>
                <div className="mt-1.5 h-1 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-[var(--operator-accent)] rounded-full" style={{ width: `${progress ?? 0}%` }} /></div>
              </div>
              <div className="min-w-0">
                <div className="flex justify-between text-[10px] text-slate-600 mb-1.5"><span>{clock(start, range !== 'today')}</span><span>{clock(start + span / 2, range !== 'today')}</span><span>{clock(end, range !== 'today')}</span></div>
                <div className="relative h-9 rounded-lg overflow-hidden bg-slate-200" aria-label={`${machine.machineName} 시간축`}>
                  {pieces.map((piece, i) => <button key={`${piece.start}:${i}`} aria-label={`${machine.machineName} ${piece.recorded ? popStateNames[piece.state] : '구간 기록 없음'} ${clock(piece.start, range !== 'today')}~${clock(piece.end, range !== 'today')}`}
                    title={`${piece.recorded ? popStateNames[piece.state] : '구간 기록 없음'} · ${clock(piece.start, range !== 'today')}~${clock(piece.end, range !== 'today')}`}
                    onClick={() => setSelected({ machine: machine.machineName, piece })}
                    className={`absolute inset-y-0 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--operator-accent)] ${piece.recorded ? piece.state === 'unknown' ? 'bg-amber-400/30' : colors[piece.state] : 'bg-slate-200'} hover:brightness-110`}
                    style={{ left: `${(piece.start - start) / span * 100}%`, width: `${(piece.end - piece.start) / span * 100}%`, ...(!piece.recorded ? { backgroundImage: 'repeating-linear-gradient(135deg,transparent,transparent 4px,rgba(148,163,184,.15) 4px,rgba(148,163,184,.15) 6px)' } : {}) }} />)}
                </div>
                <p className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-slate-500"><span>가동 <b className="font-medium text-emerald-600">{compactDuration(duration?.running ?? 0)}</b></span><span>대기 {compactDuration(duration?.idle ?? 0)}</span><span>알람 {compactDuration(duration?.alarm_stop ?? 0)}</span><span>미확인 {compactDuration(duration?.unknown ?? 0)}</span></p>
              </div>
            </div>
          </article>;
        })}
      </div>
      {selected && <div role="status" className="flex items-center justify-between gap-3 p-4 bg-slate-50 text-sm border-t"><div><strong>{selected.machine}</strong> · {selected.piece.recorded ? popStateNames[selected.piece.state] : '구간 기록 없음'}<span className="block text-xs text-slate-500 mt-1">{clock(selected.piece.start, true)} ~ {clock(selected.piece.end, true)} · {compactDuration((selected.piece.end - selected.piece.start) / 1000)}{!selected.piece.recorded && ' · 수집 상태를 판단하지 않는 구간입니다.'}</span></div><button onClick={() => setSelected(null)} aria-label="구간 상세 닫기" className="p-2 text-slate-600">✕</button></div>}
    </section>
    <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={`${panel} min-w-0 p-4 sm:p-5`} aria-label="제품별 생산량">
        <h2 className="text-lg font-semibold">무엇을 만들었나요?</h2><p className="text-xs text-slate-600 mt-1">{popRangeName[range]} 제품·프로그램별 생산량</p>
        {!products.length && <p className="py-8 text-center text-sm text-slate-600">{data ? '선택 기간의 생산 실적이 없습니다.' : '생산 실적을 불러오는 중...'}</p>}
        <div className="divide-y divide-slate-100">{products.map((product, index) => <div key={product.key} className="py-4">
          <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><span className="text-xs tabular-nums text-slate-300 pt-1">{String(index + 1).padStart(2, '0')}</span><div className="min-w-0"><h3 className="font-medium break-words">{product.name}</h3><p className="text-xs text-slate-600 mt-1">{product.programNo} · {product.machines.map(id => stats.find(s => s.machineId === id)?.machineName || id).join(', ')}{product.order && ` · ${product.order}`}</p></div></div><p className="text-xl font-semibold tabular-nums shrink-0">{integer(product.quantity)}<span className="ml-1 text-xs font-normal text-slate-600">개</span></p></div>
          <div className="h-1 bg-slate-100 rounded-full overflow-hidden mt-3"><div className="bg-[var(--operator-accent)] h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, product.quantity / Math.max(1, total) * 100))}%` }} /></div>
          {(product.estimated !== 0 || product.corrected !== 0 || product.needsReview) && <p className="text-xs text-amber-600 mt-2">{[product.estimated !== 0 && `추정 ${integer(product.estimated)}개 포함`, product.corrected !== 0 && `보정 ${integer(product.corrected)}개 포함`, product.needsReview && '작업지시 연결 확인 필요'].filter(Boolean).join(' · ')}</p>}
        </div>)}</div>
      </section>
      <section className={`${panel} min-w-0 p-4 sm:p-5`} aria-label="집계 내역">
        <h2 className="vx-section-title font-semibold">집계 내역</h2>
        <dl className="mt-3 space-y-2 text-sm text-slate-700">
          <div className="flex justify-between"><dt>단절 구간 추정 · 실적 포함</dt><dd>{data ? `${integer(estimated)}개` : '—'}</dd></div>
          <div className="flex justify-between"><dt>수동 보정 · 실적 포함</dt><dd>{data ? `${integer(corrected)}개` : '—'}</dd></div>
          <div className="flex justify-between"><dt>확인 필요 · 실적 제외</dt><dd>{data ? `${integer(data.reviewQuantity ?? 0)}개` : '—'}</dd></div>
        </dl>
      </section>
    </div>
    </details>
  </div>;
}

function Metric({ label, value, suffix, detail, warning = false }: { label: string; value: string; suffix?: string; detail: string; warning?: boolean }) {
  return <div className={`${panel} p-2.5 sm:p-4`}>
    <p className="text-xs font-medium text-slate-600">{label}</p>
    <p className={`my-1 break-words font-semibold tracking-tight tabular-nums ${warning ? 'text-amber-800' : ''}`}>
      <span className="text-lg sm:text-3xl">{value}</span>{suffix && <span className="ml-1 text-[10px] font-normal text-slate-600 sm:text-sm">{suffix}</span>}
    </p>
    <p className="text-[10px] text-slate-600 sm:text-xs">{detail}</p>
  </div>;
}
