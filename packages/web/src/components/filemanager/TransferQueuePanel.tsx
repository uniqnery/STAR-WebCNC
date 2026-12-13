import { formatWorkTimestamp } from '../../lib/workHistory';
import { useEffect } from 'react';
import { useMachineStore } from '../../stores/machineStore';
import { useFileStore } from '../../stores/fileStore';
import type { FileOperationHistoryItem, TransferJob } from '../../stores/fileStore';


export function TransferQueuePanel() {
  const machines = useMachineStore(s => s.machines);
  const transferQueue = useFileStore((s) => s.transferQueue);
  const fileHistory = useFileStore((s) => s.fileHistory);
  const fileHistoryLoading = useFileStore((s) => s.fileHistoryLoading);
  const loadFileHistory = useFileStore((s) => s.loadFileHistory);

  const activeTransfers = transferQueue.filter((job) => job.status === 'PENDING' || job.status === 'TRANSFERRING');

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !useFileStore.getState().fileHistoryLoading) void loadFileHistory();
    };
    refresh();
    const timer = window.setInterval(refresh, 8000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadFileHistory]);

  return (
    <div className="bg-white rounded-lg shadow flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200 flex-shrink-0">
        <span className="text-xs font-semibold text-slate-700">
          전체 호기 파일 작업 이력 ({fileHistory.length})
        </span>
        {fileHistoryLoading && <span className="text-[11px] text-gray-500">조회 중</span>}
      </div>

      {activeTransfers.length > 0 && (
        <div className="px-3 py-2 border-b border-slate-200 flex-shrink-0 space-y-1.5">
          {activeTransfers.slice(0, 3).map((job) => (
            <TransferProgressRow key={job.id} job={job} />
          ))}
          {activeTransfers.length > 3 && (
            <div className="text-[11px] text-gray-500">외 {activeTransfers.length - 3}건 진행 중</div>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-1" style={{ scrollbarGutter: 'stable' }}>
        {fileHistory.length === 0 ? (
          <div className="flex items-center justify-center h-full text-gray-600 text-xs">
            파일 작업 이력이 없습니다
          </div>
        ) : (
          <div className="space-y-1">
            {fileHistory.map((item) => (
              <FileHistoryRow key={item.id} item={item} machineLabel={item.machineId ? machines.find(machine => machine.machineId === item.machineId)?.name || item.machineId : '공유 저장소'} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TransferProgressRow({ job }: { job: TransferJob }) {
  const label = job.direction === 'PC_TO_CNC' ? 'PC -> CNC' : 'CNC -> PC';
  const progress = Math.max(0, Math.min(100, job.progress));

  return (
    <div className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2 text-[11px]">
      <span className="font-medium text-blue-300">{label}</span>
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <span className="font-mono text-slate-800 truncate" title={job.fileName}>{job.fileName}</span>
          <span className="text-gray-500 flex-shrink-0">{progress}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-blue-500 transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
      <span className="text-right text-blue-300">진행 중</span>
    </div>
  );
}

function getOperationLabel(type: string): { label: string; color: string } {
  switch (type) {
    case 'UPLOAD_SHARE':
      return { label: 'PC 업로드', color: 'text-sky-400' };
    case 'DELETE_SHARE':
      return { label: 'PC 삭제', color: 'text-red-700' };
    case 'EDIT_SHARE':
      return { label: 'PC 저장', color: 'text-amber-300' };
    case 'TRANSFER_PC_TO_CNC':
      return { label: 'PC→CNC', color: 'text-blue-700' };
    case 'TRANSFER_CNC_TO_PC':
      return { label: 'CNC→PC', color: 'text-green-800' };
    case 'DELETE_REPO':
      return { label: '저장소 삭제', color: 'text-red-700' };
    case 'EDIT_REPO':
      return { label: '저장소 저장', color: 'text-amber-300' };
    default:
      return { label: type, color: 'text-slate-600' };
  }
}

function FileHistoryRow({ item, machineLabel }: { item: FileOperationHistoryItem; machineLabel: string }) {
  const op = getOperationLabel(item.operationType);
  const statusStyles: Record<string, string> = {
    PENDING: 'text-blue-700',
    SUCCESS: 'text-green-800',
    FAILURE: 'text-red-700',
  };
  const statusLabels: Record<string, string> = {
    PENDING: '진행 중',
    SUCCESS: '완료',
    FAILURE: '실패',
  };
  const status = item.status || 'PENDING';
  const { date, time } = formatWorkTimestamp(item.startedAt);

  return (
    <div className="grid min-h-6 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 py-1 text-xs sm:grid-cols-[5rem_6rem_4rem_4rem_minmax(0,1fr)_3rem]">
      <span className="whitespace-nowrap font-mono text-slate-600">
        <span className="block">{date}</span><span className="block">{time}</span>
      </span>
      <span className="truncate font-medium text-slate-800" title={machineLabel}>{machineLabel}</span>
      <span className="order-4 truncate text-gray-500 sm:order-none" title={item.userName}>
        {item.userName || 'unknown'}
      </span>
      <span className={`text-right font-medium sm:text-left ${op.color}`}>
        {op.label}
      </span>
      <span className="order-4 truncate font-mono text-slate-900 sm:order-none" title={item.fileName}>
        {item.fileName}
      </span>
      <span className={`order-4 text-right sm:order-none ${statusStyles[status] ?? 'text-slate-600'}`} title={item.errorMessage ?? undefined}>
        {statusLabels[status] ?? status}
      </span>
    </div>
  );
}
