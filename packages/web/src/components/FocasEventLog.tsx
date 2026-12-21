// FOCAS 이벤트 로그 + 사용자 기록 탭 공용 컴포넌트

import { memo, useMemo, useState } from 'react';
import { FocasEvent } from '../stores/machineStore';

function getEventIcon(type: FocasEvent['type']): string {
  switch (type) {
    case 'CYCLE_START':
    case 'CYCLE_START_ACK':   return '▶';
    case 'FEED_HOLD':         return '⏸';
    case 'RESET':
    case 'ALARM_CLEAR':       return 'R';
    case 'PROGRAM_SELECT':    return 'P';
    case 'M20_COMPLETE':      return '✓';
    case 'CONTROL_LOCK':
    case 'CONTROL_UNLOCK':    return '🔒';
    case 'SCHEDULER_STARTED': return '▶';
    case 'SCHEDULER_STOPPED': return '■';
    case 'SCHEDULER_COMPLETED': return '✓✓';
    case 'SCHEDULER_ROW_COMPLETED': return '✓';
    case 'SCHEDULER_PAUSED':  return '⚠';
    case 'SCHEDULER_ERROR':   return '✕';
    case 'INTERLOCK_FAIL':    return '⚠';
    case 'ONE_CYCLE_STOP_ON': return '⏸';
    case 'ONE_CYCLE_STOP_OFF': return '▷';
    case 'HEAD_ON':           return '◉';
    default:                  return '·';
  }
}

function getRowStyle(event: FocasEvent): string {
  const level = event.level ?? getImpliedLevel(event.type);
  switch (level) {
    case 'error': return 'text-red-800 bg-red-50 dark:text-red-400 dark:bg-red-950/30';
    case 'warn':  return 'text-amber-800 bg-amber-50 dark:text-yellow-300 dark:bg-yellow-950/20';
    default:      return 'text-slate-700 dark:text-gray-300';
  }
}

function getImpliedLevel(type: FocasEvent['type']): 'error' | 'warn' | 'info' {
  if (['SCHEDULER_ERROR', 'INTERLOCK_FAIL'].includes(type)) return 'error';
  if (['SCHEDULER_PAUSED', 'ONE_CYCLE_STOP_ON'].includes(type)) return 'warn';
  return 'info';
}

interface FocasEventLogProps {
  events: FocasEvent[];
  userActivityContent?: React.ReactNode;
  /** 사용자 기록 탭 이름 (기본: 사용자 기록) */
  userActivityLabel?: string;
  /** false면 이벤트 로그 탭 없이 사용자 기록만 보여준다 (조작반·스케줄러 기록 박스) */
  showEventTab?: boolean;
}

const timeFormatter = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const FocasEventLog = memo(function FocasEventLog({ events, userActivityContent, userActivityLabel = '사용자 기록', showEventTab = true }: FocasEventLogProps) {
  const hasUserActivity = userActivityContent !== undefined;
  const activityOnly = hasUserActivity && !showEventTab;
  const [activeTab, setActiveTab] = useState<'user' | 'event'>('user');
  const rows = useMemo(() => [...events].reverse().map(event => {
    const date = new Date(event.timestamp);
    return { event, time: Number.isFinite(date.getTime()) ? timeFormatter.format(date) : '—' };
  }), [events]);

  return (
    <div className="focas-event-log bg-white dark:bg-gray-800 rounded-lg shadow flex flex-col h-full">
      {/* 헤더 / 탭 */}
      <div className="flex items-center gap-1 px-3 py-1.5 border-b border-gray-200 dark:border-gray-700 shrink-0">
        {activityOnly ? (
          <h3 className="vx-section-title text-sm font-semibold text-gray-900 dark:text-white">{userActivityLabel}</h3>
        ) : hasUserActivity ? (
          <div className="vx-tabs flex items-center gap-1">
            <button
              data-active={activeTab === 'user' || undefined}
              onClick={() => setActiveTab('user')}
              className={`text-xs font-semibold px-2.5 py-0.5 rounded transition-colors ${
                activeTab === 'user'
                  ? 'bg-[var(--operator-accent-soft,#eff6ff)] text-[color:var(--operator-ink,#1e40af)] dark:bg-blue-600 dark:text-white'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              {userActivityLabel}
            </button>
            <button
              data-active={activeTab === 'event' || undefined}
              onClick={() => setActiveTab('event')}
              className={`text-xs font-semibold px-2.5 py-0.5 rounded transition-colors ${
                activeTab === 'event'
                  ? 'bg-[var(--operator-accent-soft,#eff6ff)] text-[color:var(--operator-ink,#1e40af)] dark:bg-blue-600 dark:text-white'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              이벤트 로그
            </button>
          </div>
        ) : (
          <h3 className="vx-section-title text-sm font-semibold text-gray-900 dark:text-white">이벤트 로그</h3>
        )}
      </div>

      {/* 콘텐츠 */}
      <div className="flex-1 overflow-y-auto font-mono text-xs">
        {hasUserActivity && (activityOnly || activeTab === 'user') ? (
          userActivityContent
        ) : (
          events.length === 0 ? (
            <div className="text-center text-gray-500 py-4">이벤트 대기 중...</div>
          ) : (
            rows.map(({ event, time }) => (
              <div
                key={event.id}
                className={`flex items-center gap-2 px-1.5 h-6 shrink-0 ${getRowStyle(event)}`}
              >
                <span className="text-gray-500 tabular-nums w-[72px] shrink-0">
                  {time}
                </span>
                <span className="w-5 text-center shrink-0 opacity-70">{getEventIcon(event.type)}</span>
                <span className="flex-1 truncate">{event.message}</span>
              </div>
            ))
          )
        )}
      </div>
    </div>
  );
});
