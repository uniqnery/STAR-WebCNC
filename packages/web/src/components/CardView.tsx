// CardView Component - 장비별 상세 정보 카드 + Quick Action 팝오버

import { Machine, useMachineStore } from '../stores/machineStore';
import { compactDuration } from '../lib/popDisplay';
import { dashboardPrograms } from '../lib/dashboardDisplay';
import { dashboardCounterProgress, dashboardInteger, type DashboardProduction } from '../lib/dashboardProduction';
import {
  getStatusFromTelemetry,
  getStatusText,
  sortMachinesByNumber,
} from '../lib/machineUtils';

const statusHeader = {
  running: 'bg-[#218052] text-white dark:bg-[#1f684a]',
  idle: 'bg-[#f1ca5f] text-[#30250e] dark:bg-[#d8af4f]',
  alarm: 'bg-[#b83d4a] text-white dark:bg-[#9e3341]',
  offline: 'bg-[#e5eaf0] text-[#39485c] dark:bg-[#384658] dark:text-[#e9eef5]',
} as const;

interface CardViewProps {
  machines: Machine[];
  onSelectMachine: (machineId: string) => void;
  productionByMachine?: Record<string, DashboardProduction>;
}

export function CardView({ machines, onSelectMachine, productionByMachine }: CardViewProps) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
    {sortMachinesByNumber(machines).map(machine => (
      <MachineStatusCard key={machine.id} machine={machine} production={productionByMachine?.[machine.machineId]}
        onClick={() => onSelectMachine(machine.machineId)} />
    ))}
  </div>;
}

export interface MachineStatusCardProps {
  machine: Machine;
  onClick?: (e: React.MouseEvent) => void;
  compact?: boolean;
  production?: DashboardProduction;
}

export function MachineStatusCard({ machine, onClick, compact = false, production }: MachineStatusCardProps) {
  const liveData = useMachineStore(s => s.telemetryMap[machine.machineId]);
  const daily = useMachineStore(s => s.dailyRunRates[machine.machineId]);
  const activeAlarms = useMachineStore(s => s.activeAlarms[machine.machineId]);
  const telemetry = liveData ?? machine.realtime?.telemetry;
  const status = getStatusFromTelemetry(telemetry, liveData != null || machine.realtime?.status === 'online');
  const program = dashboardPrograms(telemetry).find(item => item.number);
  const programKey = (number?: string) => number?.trim().toUpperCase().replace(/^O0*/, '');
  const matchedProduct = program?.number && programKey(program.number) === programKey(production?.recentProgram)
    ? production?.recentName : undefined;
  const product = telemetry?.productName?.trim() || program?.comment || matchedProduct;
  const alarm = activeAlarms?.[0];
  const alarmCount = activeAlarms?.length ?? 0;
  const progress = dashboardCounterProgress(telemetry);

  return (
    <article onClick={onClick} aria-label={machine.name} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.currentTarget.click();
        }
      } : undefined}
      data-status={status}
      className={`vx-machine rounded-lg border border-slate-200 bg-white text-[color:var(--operator-ink)] ${onClick ? 'cursor-pointer transition-shadow hover:shadow-md' : ''}`}>
      <header className={`vx-card-head flex items-start justify-between gap-2 rounded-t-[7px] px-3.5 py-2.5 ${statusHeader[status]}`}>
        <div className="vx-ident min-w-0">
          <h3 className="vx-machine-name break-words font-semibold leading-snug !text-inherit">{machine.name}</h3>
          <p className="vx-machine-meta text-xs opacity-90">{machine.machineId}{machine.modelName && <span className="vx-only hidden"> · {machine.modelName}</span>}</p>
        </div>
        <span className="vx-status-chip inline-flex shrink-0 items-center gap-1.5 rounded border border-current/30 px-1.5 py-0.5 text-xs font-bold">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          {getStatusText(status)}
        </span>
      </header>

      <div className="px-3.5 py-2.5">
        <div className="min-h-10">
          {status === 'alarm' ? (
            <p className="break-words text-sm font-semibold text-rose-800">
              {alarm ? `${alarm.category ? `${alarm.category} ` : '알람 '}${alarm.alarmNo}${alarm.alarmMsg ? ` · ${alarm.alarmMsg}` : ''}` : '알람 상세 확인 중'}
              {alarmCount > 1 && <span className="ml-1 whitespace-nowrap text-xs font-normal">외 {alarmCount - 1}건</span>}
            </p>
          ) : status === 'offline' ? (
            <p className="text-sm font-medium text-slate-600">실시간 수신 없음</p>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <p className="min-w-0 break-words text-sm font-semibold">{product || (status === 'idle' ? '작업 대기 중' : '제품명 미확인')}</p>
              {program && <span className="break-all font-mono text-xs text-slate-600">{program.number}</span>}
            </div>
          )}
          {status === 'offline' && telemetry && <p className="mt-1 text-xs text-slate-600">카운트는 마지막 수신값</p>}
        </div>

        <dl className="grid grid-cols-2 gap-x-2 border-t border-slate-100 pt-2">
          <div className="vx-count min-w-0">
            <dt className="vx-label text-xs text-slate-600">카운트 / 프리셋</dt>
            <dd className="mt-0.5 break-words text-sm font-semibold tabular-nums">
              <span className="vx-count-value">{dashboardInteger(telemetry?.partsCount)}</span> <span className="vx-count-target text-slate-600">/ {dashboardInteger(telemetry?.presetCount)}</span>
            </dd>
            {progress !== null && <div aria-hidden="true" className="vx-progress mt-1 h-1 overflow-hidden rounded bg-slate-100">
              <div className="vx-progress-fill h-full rounded bg-[var(--operator-accent)]" style={{ width: `${progress}%` }} />
            </div>}
          </div>
          <div className="min-w-0">
            <dt className="vx-label text-xs text-slate-600">오늘 가동</dt>
            <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-sm font-semibold tabular-nums">
              {daily ? compactDuration(daily.runningSeconds) : '—'}
              {daily?.rate != null && <span className="text-xs font-normal text-slate-600">{daily.rate.toFixed(1)}%</span>}
            </dd>
            {daily?.incomplete && <p className="text-[10px] text-slate-600">일부 시간 미확인</p>}
          </div>
        </dl>
      </div>

      {!compact && <footer className="flex flex-wrap justify-between gap-x-2 border-t border-slate-100 px-3.5 py-2 text-xs text-slate-600">
        <span>오늘 생산 <b className="tabular-nums text-[color:var(--operator-ink)]">{dashboardInteger(production?.totalParts)}개</b></span>
        {production && (production.estimatedParts !== 0 || production.correctedParts !== 0) && <span>추정·보정 포함</span>}
      </footer>}
    </article>
  );
}
