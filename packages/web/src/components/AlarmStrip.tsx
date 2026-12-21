import type { Alarm, OperatorMessage } from '../stores/machineStore';

interface AlarmStripProps {
  alarms: Alarm[];
  /** Operator messages the CNC is showing (PMC external and macro messages), read as the CNC's own text. */
  messages?: OperatorMessage[];
}

export function AlarmStrip({ alarms, messages = [] }: AlarmStripProps) {
  const hasAlarms = alarms.length > 0;
  const hasMsgs = messages.length > 0;
  const hasAny = hasAlarms || hasMsgs;

  return (
    <div className={`h-full rounded-lg border px-3 py-2 flex flex-col gap-1 overflow-y-auto transition-colors ${
      hasAlarms ? 'bg-red-50 border-red-200' : hasMsgs ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-200'
    }`}>
      {hasAny ? (
        <>
          {alarms.map((a) => (
            <div key={a.id} className="flex items-start gap-2 min-w-0 shrink-0">
              <span className="shrink-0 text-[10px] max-lg:text-[7.5px] font-bold text-red-800 leading-4 tabular-nums">
                {a.category ? `${a.category}` : 'ALM'} {a.alarmNo}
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
  );
}
