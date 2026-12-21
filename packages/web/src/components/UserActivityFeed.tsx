// 사용자 기록 피드 — 스케줄러/조작반 페이지 공용

import { memo, useEffect, useMemo } from 'react';
import { describeWorkActivity, formatWorkTimestamp } from '../lib/workHistory';
import { useMachineStore, useUserActivities, UserActivityPage, UserActivity } from '../stores/machineStore';

const ROLE_LABEL: Record<string, string> = {
  ADMIN: '관리자',
  HQ_ENGINEER: '본사 엔지니어',
  USER: '일반 사용자',
};



function getRowStyle(activity: UserActivity): string {
  const a = activity.action;
  if (a.includes('오류') || a.includes('거부')) return 'text-red-800 bg-red-50 dark:text-red-400 dark:bg-red-950/30';
  if (a.includes('일시정지') || a.includes('인터록')) return 'text-amber-800 bg-amber-50 dark:text-yellow-300 dark:bg-yellow-950/20';
  return 'text-slate-700 dark:text-gray-300';
}

interface UserActivityFeedProps {
  machineId: string;
  page: UserActivityPage;
}

export const UserActivityFeed = memo(function UserActivityFeed({ machineId, page }: UserActivityFeedProps) {
  const activities = useUserActivities(machineId, page);
  const loadUserActivities = useMachineStore((state) => state.loadUserActivities);
  const rows = useMemo(() => activities.map(activity => ({
    activity, ...formatWorkTimestamp(activity.timestamp),
    description: describeWorkActivity(activity.action, activity.detail),
  })), [activities]);

  useEffect(() => {
    if (machineId) void loadUserActivities(machineId, page);
  }, [machineId, page, loadUserActivities]);

  if (activities.length === 0) {
    return (
      <div className="vx-empty text-center text-gray-500 py-4 font-mono text-xs">기록 없음</div>
    );
  }

  return (
    <>
      {rows.map(({ activity: a, date, time, description }) => (
        <div
          key={a.id}
          className={`flex items-start gap-2 px-1.5 py-0.5 min-h-[24px] shrink-0 font-mono text-xs ${getRowStyle(a)}`}
        >
          <span className="shrink-0 whitespace-nowrap text-slate-600 tabular-nums sm:min-w-[125px]">
            <span className="block sm:inline">{date}</span><span className="block sm:ml-1 sm:inline">{time}</span>
          </span>
          <span className="hidden w-[72px] shrink-0 truncate sm:block">
            {a.actor ? (ROLE_LABEL[a.actor.role] ?? a.actor.role) : '—'}
          </span>
          <span className="w-[48px] shrink-0 truncate sm:w-[64px]">
            {a.actor?.displayName || a.actor?.username || '—'}
          </span>
          <span className="min-w-0 flex-1 break-words">
            {description}
          </span>
        </div>
      ))}
    </>
  );
});
