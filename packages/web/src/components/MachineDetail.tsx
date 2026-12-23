import './MachineDetail.css';
import { counterInteger, formatCounter, formatExpectedFinish, remainingCountSeconds } from '../lib/countDisplay';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMachineStore, useMachineTelemetry, useMachineAlarms } from '../stores/machineStore';
import { useTemplateStore } from '../stores/templateStore';
import { useAuthStore } from '../stores/authStore';
import { getStatusColor, getStatusFromTelemetry } from '../lib/machineUtils';
import { type DashboardProduction } from '../lib/dashboardProduction';
import { dashboardPrograms } from '../lib/dashboardDisplay';
import { ncDataApi, productionApi } from '../lib/api';
import { parsePopData, type PopData } from '../lib/popData';
import { programKey } from '../lib/productionItems';
import { MachineRunTimeline } from './pop/MachineProductionOverview';
import { AlarmGuideDialog } from './AlarmGuideDialog';
import type { Alarm } from '../stores/machineStore';

const timestamp = (value: string) => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
const cycle = (value?: number) => typeof value === 'number' && Number.isFinite(value) && value > 0
  ? `${Math.floor(value / 60)}분 ${Math.floor(value % 60)}초` : '측정 대기';

const statusBadge = {
  running: ['가동 중', 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'],
  idle: ['대기 중', 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'],
  alarm: ['알람', 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200'],
  offline: ['오프라인', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
} as const;

const mobileHeaderStatus = {
  running: ['▶', 'border-[#22c55e] bg-[#e8f4ed] text-[#174b37] dark:border-[#4ade80] dark:bg-[#193d33] dark:text-[#d4f9e5]'],
  idle: ['Ⅱ', 'border-[#eab308] bg-[#f6f0e4] text-[#594424] dark:border-[#facc15] dark:bg-[#413627] dark:text-[#f4e4bf]'],
  alarm: ['!', 'border-[#c04f5a] bg-[#fbecee] text-[#792731] dark:border-[#f28b95] dark:bg-[#4a2931] dark:text-[#ffe0e4]'],
  offline: ['–', 'border-[#8290a1] bg-[#eef1f5] text-[#435064] dark:border-[#9eafc2] dark:bg-[#303b4c] dark:text-[#e5edf6]'],
} as const;

function ProductionProgress({ machineId }: { machineId: string }) {
  const [snapshot, setSnapshot] = useState<{ count?: number | null; preset?: number | null; cycle?: number | null; readAt: number }>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await ncDataApi.readCount(machineId);
        if (!active || !response.success || !Array.isArray(response.data?.fields)) return;
        const { fields, cycleTimeSeconds } = response.data;
        if (fields.some(field => !field || !['macro', 'pcode'].includes(field.varType) || (field.value !== null && !Number.isFinite(field.value)))) return;
        setSnapshot({
          count: fields.find(field => field.key === 'count')?.value,
          preset: fields.find(field => field.key === 'preset')?.value,
          cycle: cycleTimeSeconds,
          readAt: Date.now(),
        });
      } catch {
        // Keep the last successful read until its freshness window expires.
      } finally {
        pending = false;
      }
    };
    void load();
    const polling = setInterval(load, 5000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; clearInterval(polling); clearInterval(clock); };
  }, [machineId]);

  const fresh = snapshot && now - snapshot.readAt < 15000;
  const count = fresh ? snapshot.count : null;
  const preset = fresh ? snapshot.preset : null;
  const target = typeof preset === 'number' ? counterInteger(preset) : 0;
  const progress = typeof count === 'number' && count >= 0 && target > 0
    ? Math.min(100, 100 * counterInteger(count) / target) : null;
  const remaining = remainingCountSeconds(preset, count, snapshot?.cycle);
  return <div className="vx-count mt-3 rounded border border-slate-200 p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="vx-label text-sm font-semibold">카운트 진행률</span>
      <span className="text-sm font-semibold tabular-nums"><span className="vx-count-value">{formatCounter(count)}</span> <span className="vx-count-target">/ {formatCounter(preset)}</span>{progress !== null && <span className="vx-count-pct ml-2 text-xs text-slate-600">{Math.floor(progress)}%</span>}</span>
    </div>
    <div className="vx-progress mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
      role={progress === null ? undefined : 'progressbar'} aria-label="카운트 진행률" aria-valuenow={progress ?? undefined}>
      {progress !== null && <div className="vx-progress-fill h-full rounded-full bg-[var(--operator-accent,#1d4ed8)]" style={{ width: `${progress}%` }} />}
    </div>
    <p className="vx-count-sub mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
      <span className="text-slate-600">예상 종료 시각</span>
      <strong className="tabular-nums">{snapshot ? formatExpectedFinish(now, remaining) : '—'}</strong>
    </p>
  </div>;
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0 rounded bg-slate-50 p-2">
    <dt className="vx-label text-xs text-slate-600">{label}</dt>
    <dd className="mt-1 break-words font-semibold">{children}</dd>
  </div>;
}

export function MachineDetail({ machineId, production, onClose }: {
  machineId: string; production?: DashboardProduction; onClose: () => void;
}) {
  const machine = useMachineStore(state => state.machines.find(m => m.machineId === machineId));
  const live = useMachineTelemetry(machineId);
  const alarms = useMachineAlarms(machineId);
  const template = useTemplateStore(state => state.templates.find(t => t.templateId === machine?.template?.templateId));
  const role = useAuthStore(state => state.user?.role);
  const [data, setData] = useState<PopData | null>(null);
  const [error, setError] = useState(false);
  const [badPhoto, setBadPhoto] = useState(false);
  const [guideAlarm, setGuideAlarm] = useState<Alarm | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let alive = true, busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await productionApi.getStats('today', machineId);
        if (!response.success) throw new Error('History unavailable');
        if (alive) { setData(parsePopData(response.data)); setError(false); }
      } catch { if (alive) setError(true); }
      finally { busy = false; }
    };
    void load();
    const timer = setInterval(load, 10000);
    return () => { alive = false; clearInterval(timer); };
  }, [machineId]);

  const isPreviewMachine = machine?.machineId === 'MC-001' && machine.modelName?.trim().toUpperCase() === 'SR-20R4E';
  const photo = template?.systemInfo.photoUrl?.trim() || (isPreviewMachine ? '/images/mc-001-sr-20r4e-preview.png' : undefined);
  const photoSrc = photo && (/^https:\/\//i.test(photo) || /^\/(?!\/)/.test(photo)) ? photo : null;
  const showPhoto = photoSrc && !badPhoto;
  useEffect(() => { setBadPhoto(false); }, [photoSrc]);

  if (!machine) return null;
  const online = machine.realtime?.status === 'online' || Boolean(live);
  const telemetry = online ? live ?? machine.realtime?.telemetry : undefined;
  const status = getStatusFromTelemetry(telemetry, online);
  const messages = telemetry?.operatorMessages ?? [];
  const programs = dashboardPrograms(telemetry);
  const main = programs[0]?.number;
  const latest = data?.latest?.find(row => row.machineCode === machineId);
  const currentComment = main && programKey(main) === programKey(latest?.programNo) ? latest?.programComment?.trim() : undefined;
  const matchesLast = Boolean(main) && programKey(main) === programKey(production?.recentProgram);
  const name = telemetry?.productName?.trim() || programs[0]?.comment || currentComment || (matchesLast ? production?.recentName : '') || '품목 미지정';
  const observed = latest?.observedAt;

  return <dialog ref={dialog} onCancel={onClose} onClose={onClose} aria-labelledby="machine-detail-title"
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    className="operator-main m-auto max-h-[90dvh] w-[min(96vw,52rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white text-[color:var(--operator-ink)] shadow-xl backdrop:bg-black/55">
    <div className="p-4 sm:p-5">
      <header className={`machine-detail-header mb-4 flex items-start justify-between gap-3 max-sm:-mx-4 max-sm:-mt-4 max-sm:border-t-2 max-sm:px-4 max-sm:py-3 sm:border-0 sm:!bg-transparent sm:!text-[color:var(--operator-ink)] ${mobileHeaderStatus[status][1]}`}>
        <div className="machine-detail-header-main flex min-w-0 items-center gap-3">
          <div className="machine-detail-identity vx-machine vx-ident min-w-0" data-status={status}>
            <h2 id="machine-detail-title" className="vx-machine-name break-words text-xl font-semibold max-sm:!text-inherit">{machine.name}</h2>
            <p className="vx-machine-meta text-sm opacity-90 sm:text-slate-600">{machine.machineId}{machine.modelName ? ` · ${machine.modelName}` : ''}</p>
            <p role="status" className="mt-1.5 flex items-center gap-1.5 text-sm font-bold sm:hidden">
              <span aria-hidden="true">{mobileHeaderStatus[status][0]}</span>
              {statusBadge[status][0]}
            </p>
            <p className={`machine-detail-status mt-2 hidden items-center gap-2 rounded-md px-3 py-1.5 text-sm font-bold sm:inline-flex ${statusBadge[status][1]}`}><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${getStatusColor(status)}`} />{statusBadge[status][0]}</p>
          </div>
        </div>
        <button type="button" className="shrink-0 rounded border border-current/20 px-3 py-1.5 text-sm sm:border-slate-200" onClick={onClose}>닫기</button>
      </header>
      <div className="machine-detail-intro">
        <div className="machine-detail-photo-panel rounded-lg border border-slate-200 bg-white p-3">
          {showPhoto ? (
            <picture>
              <source media="(min-width: 1024px) and (hover: hover) and (pointer: fine)" srcSet={photoSrc} />
              <img alt={machine.name} onError={() => setBadPhoto(true)} referrerPolicy="no-referrer" />
            </picture>
          ) : <p className="text-sm text-slate-600">장비 사진 미등록</p>}
        </div>
        <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-3">
          <h3 className="vx-section-title mb-2 font-semibold">생산 정보</h3>
          <dl className="grid grid-cols-2 gap-2">
            <Metric label="가공 품목">{telemetry ? name : '—'}</Metric>
            <Metric label="설비 사이클 타임">{telemetry ? cycle(telemetry.cycleTime) : '—'}</Metric>
            <Metric label="메인 프로그램">{main || '—'}</Metric>
            <Metric label="서브 프로그램">{telemetry?.subProgramNo || programs[1]?.number || '—'}</Metric>
          </dl>
          <ProductionProgress key={machineId} machineId={machineId} />
        </section>
      </div>
      <div className="space-y-3">
        <MachineRunTimeline data={data} machineId={machineId} />
        {error && <p role="status" className="text-xs text-amber-700">가동 이력 갱신에 실패했습니다.</p>}
        <section className="rounded-lg border border-slate-200 bg-white p-3">
          <h3 className="vx-section-title font-semibold">현재 알람</h3>
          {alarms.length || messages.length ? <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm">
            {alarms.map(alarm => <li key={alarm.id} className="flex items-start gap-2 rounded bg-red-50 p-2 text-red-700">
              <div className="min-w-0 flex-1">
                <b>{alarm.category ?? ''}{alarm.category ? String(alarm.alarmNo).padStart(4, '0') : alarm.alarmNo}</b> {alarm.alarmMsg}<br /><span className="text-xs">{timestamp(alarm.occurredAt)}</span>
              </div>
              <button type="button" onClick={() => setGuideAlarm(alarm)}
                className="alarm-guide-button shrink-0 rounded bg-[#8c3a44] px-2 py-1 text-xs font-medium text-white hover:bg-[#76303a]">상세보기</button>
            </li>)}
            {messages.map(message => <li key={`${message.msgType}-${message.number}-${message.message}`} className="flex items-start gap-2 rounded bg-amber-50 p-2 text-amber-800">
              <div className="min-w-0 flex-1"><b>MSG{message.number > 0 ? ` ${message.number}` : ''}</b> {message.message}</div>
              {message.number > 0 && <button type="button"
                onClick={() => setGuideAlarm({ id: `msg-${message.number}`, alarmNo: message.number, alarmMsg: message.message, category: 'OP', occurredAt: '' })}
                className="alarm-guide-button shrink-0 rounded bg-[#8a6420] px-2 py-1 text-xs font-medium text-white hover:bg-[#74531a]">상세보기</button>}
            </li>)}
          </ul> :<p className="mt-1 text-sm text-slate-600">{!online || telemetry?.alarmActive ? '알람 상세 확인 불가' : '활성 알람 없음'}</p>}
        </section>
        <details className="rounded-lg border border-slate-200 bg-white p-3">
          <summary className="vx-section-title cursor-pointer font-semibold">장비 정보</summary>
          <dl className="mt-2 grid grid-cols-2 gap-2">
            <Metric label="시리얼 번호">{machine.serialNumber || '—'}</Metric>
            <Metric label="CNC 모델">{[machine.template?.cncType, machine.template?.seriesName].filter(Boolean).join(' ') || '—'}</Metric>
            <Metric label="마지막 가동 데이터 수신">{observed ? timestamp(observed) : '—'}</Metric>
            {(role === 'ADMIN' || role === 'HQ_ENGINEER') && <>
              <Metric label="장비 IP">{machine.ipAddress || '—'}</Metric>
              <Metric label="포트">{machine.port ?? '—'}</Metric>
            </>}
          </dl>
        </details>
        <nav aria-label="장비 바로가기" className="flex flex-wrap gap-2">
          {[
            ['원격 조작반', '/remote'],
            ['스케줄러', '/scheduler'],
            ['파일 트랜스퍼', '/transfer'],
            ['가동·생산 이력 보기', `/pop?machineId=${encodeURIComponent(machineId)}`],
          ].map(([label, href]) => <Link key={href} to={href} className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm">{label}</Link>)}
        </nav>
      </div>
    </div>
    {guideAlarm && <AlarmGuideDialog key={guideAlarm.id} machineId={machineId} alarm={guideAlarm} onClose={() => setGuideAlarm(null)} />}
  </dialog>;
}
