// 알람·메시지 박스 — 리모트 패널, 모니터링, 스케줄러 화면 하단.
// machineId를 주면 박스를 눌러 상세보기를 연다: 1건이면 바로, 여러 건이면 목록에서 골라 연다.
import { useEffect, useRef, useState } from 'react';
import type { Alarm, OperatorMessage } from '../stores/machineStore';
import { AlarmGuideDialog } from './AlarmGuideDialog';

interface AlarmStripProps {
  alarms: Alarm[];
  /** Operator messages the CNC is showing (PMC external and macro messages), read as the CNC's own text. */
  messages?: OperatorMessage[];
  /** 상세보기를 찾을 장비. 없으면 박스는 표시만 한다. */
  machineId?: string;
}

type GuideTarget = { key: string; alarmNo: number; alarmMsg: string; category?: string; kind: 'alarm' | 'message' };

const label = (t: GuideTarget) => `${t.category ?? ''}${t.category ? String(t.alarmNo).padStart(4, '0') : t.alarmNo}`;

function AlarmPicker({ targets, onPick, onClose }: { targets: GuideTarget[]; onPick: (t: GuideTarget) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onCancel={onClose} onClose={onClose} aria-labelledby="alarm-picker-title"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="operator-main m-auto max-h-[80dvh] w-[min(96vw,30rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white text-[color:var(--operator-ink)] shadow-xl backdrop:bg-black/55 max-sm:w-[calc(100vw-1.5rem)] max-sm:max-w-none">
      <div className="p-4">
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 id="alarm-picker-title" className="text-base font-semibold">현재 알람 {targets.length}건</h2>
          <button type="button" className="shrink-0 rounded border border-slate-200 px-3 py-1.5 text-sm" onClick={onClose}>닫기</button>
        </header>
        <ul className="space-y-1.5">
          {targets.map(t => (
            <li key={t.key}>
              <button type="button" onClick={() => onPick(t)}
                className="flex w-full items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-slate-100">
                <b className={`shrink-0 tabular-nums text-sm ${t.kind === 'alarm' ? 'text-[#b4505b]' : 'text-[#a87a2a]'}`}>{label(t)}</b>
                <span className="min-w-0 flex-1 truncate text-sm">{t.alarmMsg}</span>
                <span className="shrink-0 text-xs text-slate-500">상세보기 ›</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

export function AlarmStrip({ alarms, messages = [], machineId }: AlarmStripProps) {
  const hasAlarms = alarms.length > 0;
  const hasMsgs = messages.length > 0;
  const hasAny = hasAlarms || hasMsgs;
  const [picking, setPicking] = useState(false);
  const [guide, setGuide] = useState<GuideTarget | null>(null);

  // 상세보기 대상: 알람 전부 + 번호가 있는 메시지(2000번대 OP)
  const targets: GuideTarget[] = [
    ...alarms.map(a => ({ key: a.id, alarmNo: a.alarmNo, alarmMsg: a.alarmMsg, category: a.category, kind: 'alarm' as const })),
    ...messages.filter(m => m.number > 0).map(m => ({ key: `msg-${m.number}-${m.message}`, alarmNo: m.number, alarmMsg: m.message, category: 'OP', kind: 'message' as const })),
  ];
  const clickable = !!machineId && targets.length > 0;
  const open = () => {
    if (!clickable) return;
    if (targets.length === 1) setGuide(targets[0]);
    else setPicking(true);
  };

  return (
    <>
      <div
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        aria-label={clickable ? '알람 상세보기' : undefined}
        onClick={open}
        onKeyDown={event => { if (clickable && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(); } }}
        className={`h-full rounded-lg border px-3 py-2 flex flex-col gap-1 overflow-y-auto transition-colors ${
          hasAlarms ? 'bg-red-50 border-red-200' : hasMsgs ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-200'
        } ${clickable ? 'cursor-pointer hover:brightness-95 active:brightness-90' : ''}`}>
        {hasAny ? (
          <>
            {alarms.map((a) => (
              <div key={a.id} className="flex items-start gap-2 min-w-0 shrink-0">
                <span className="shrink-0 text-[10px] max-lg:text-[7.5px] font-bold text-red-800 leading-4 tabular-nums">
                  {a.category ? `${a.category}${String(a.alarmNo).padStart(4, '0')}` : `ALM ${a.alarmNo}`}
                </span>
                <span className="flex-1 text-[11px] max-lg:text-[7.5px] max-lg:font-bold text-red-800 leading-4 truncate">
                  {a.alarmMsg}
                </span>
                <span className="shrink-0 text-[10px] max-lg:text-[7.5px] max-lg:font-bold text-red-700 leading-4 tabular-nums">
                  {new Date(a.occurredAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
            ))}
            {messages.map((m) => (
              <div key={`${m.msgType}-${m.number}-${m.message}`} className="flex items-start gap-2 min-w-0 shrink-0">
                <span className="shrink-0 text-[10px] max-lg:text-[7.5px] font-bold text-amber-800 leading-4 tabular-nums">
                  MSG{m.number > 0 ? ` ${m.number}` : ''}
                </span>
                <span className="flex-1 text-[11px] max-lg:text-[7.5px] max-lg:font-bold text-amber-800 leading-4 truncate">
                  {m.message}
                </span>
              </div>
            ))}
          </>
        ) : (
          <span className="vx-empty-quiet text-[11px] max-lg:text-[7.5px] max-lg:font-bold text-gray-600 m-auto">알람 없음</span>
        )}
      </div>
      {picking && machineId && (
        <AlarmPicker targets={targets} onClose={() => setPicking(false)} onPick={t => { setPicking(false); setGuide(t); }} />
      )}
      {guide && machineId && (
        <AlarmGuideDialog machineId={machineId} alarm={{ alarmNo: guide.alarmNo, alarmMsg: guide.alarmMsg, category: guide.category }}
          onClose={() => setGuide(null)} />
      )}
    </>
  );
}
