import type { Alarm } from '../stores/machineStore';
import type { PmcMessageEntry } from '../stores/templateStore';

interface AlarmStripProps {
  alarms: Alarm[];
  pmcMessages?: PmcMessageEntry[];
}

export function AlarmStrip({ alarms, pmcMessages = [] }: AlarmStripProps) {
  const hasAlarms = alarms.length > 0;
  const hasMsgs = pmcMessages.length > 0;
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
          {pmcMessages.map((m) => (
            <div key={m.id} className="flex items-start gap-2 min-w-0 shrink-0">
              <span className="shrink-0 text-[10px] max-lg:text-[7.5px] font-bold text-amber-800 leading-4">MSG</span>
              <span className="flex-1 text-[11px] max-lg:text-[7.5px] max-lg:font-bold text-amber-800 leading-4 truncate">
                {m.message}
              </span>
            </div>
          ))}
        </>
      ) : (
        <span className="text-[11px] max-lg:text-[7.5px] max-lg:font-bold text-gray-600 m-auto">알람 없음</span>
      )}
    </div>
  );
}
