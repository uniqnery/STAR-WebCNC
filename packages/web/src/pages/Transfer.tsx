// Transfer Page - 2분할 파일 전송 + 백업 (v2)

import { uploadShareBatch, type ShareUploadResult } from '../lib/shareUploadBatch';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useMachineStore, useProgramTransferConfig } from '../stores/machineStore';
import { useAuthStore } from '../stores/authStore';
import { useFileStore } from '../stores/fileStore';
import { backupApi, fileApi } from '../lib/api';
import { wsClient } from '../lib/wsClient';
import { FileListPanel } from '../components/filemanager/FileListPanel';
import { TransferArrows } from '../components/filemanager/TransferArrows';
import { TransferQueuePanel } from '../components/filemanager/TransferQueuePanel';
import { GCodeViewer } from '../components/filemanager/GCodeViewer';
import { MOCK_GCODE_CONTENT } from '../components/filemanager/mockFileData';
import { MachineTopBar } from '../components/MachineTopBar';
import type { FileEntry, TransferDirection } from '../stores/fileStore';

type TransferTab = 'transfer' | 'backup';

interface BackupRecord {
  id: string;
  machineId: string;
  type: 'SRAM' | 'PARAMETER' | 'PROGRAM' | 'PCODE' | 'MACRO' | 'PMC' | 'FULL';
  fileName: string;
  fileSize: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  createdAt: string;
  createdBy: string;
  machineName?: string;
  errorMessage?: string;
  /** 보관 기한 (null = 호기·유형별 최근 보관분 또는 진행 중) */
  expiresAt?: string | null;
  kept?: boolean;
  /** 같은 호기·유형의 최근 완료 백업 소요 시간 (진행 중일 때만) */
  expectedMs?: number | null;
  progress?: BackupLiveProgress;
}

interface BackupLiveProgress {
  percent: number;
  stage: string;
  done?: number;
  total?: number;
}

export function Transfer({ activeTab = 'transfer' }: { activeTab?: TransferTab }) {
  const user = useAuthStore((state) => state.user);
  const { selectedMachineId } = useMachineStore();
  const canTransfer = user?.role === 'ADMIN' || user?.role === 'HQ_ENGINEER';

  const machineId = selectedMachineId || '';

  return (
    <div className="p-6 lg:p-4 flex flex-col lg:h-full lg:overflow-hidden max-lg:portrait:h-auto max-lg:portrait:min-h-[100dvh] max-lg:portrait:p-3">
      {/* MachineTopBar */}
      <div className="flex-shrink-0">
        <MachineTopBar
          pageTitle={activeTab === 'transfer' ? '프로그램 입출력' : '데이터 백업'}
          pageId={activeTab === 'transfer' ? 'transfer' : 'backup'}
          readOnlyNotice={canTransfer ? undefined : activeTab === 'transfer'
            ? '파일 목록은 조회할 수 있습니다. 전송·수정은 관리자 또는 본사 엔지니어 권한이 필요합니다.'
            : '백업 이력은 조회할 수 있습니다. 백업 실행은 관리자 또는 본사 엔지니어 권한이 필요합니다.'}
        />
      </div>

      {machineId && (
        <>
          {activeTab === 'transfer' && (
            <TransferSection machineId={machineId} canTransfer={canTransfer} />
          )}
          {activeTab === 'backup' && (
            <div className="min-h-0 flex-1 overflow-auto">
              <BackupSection machineId={machineId} canTransfer={canTransfer} />
            </div>
          )}
        </>
      )}


      {/* G-Code 뷰어 모달 */}
      {activeTab === 'transfer' && <GCodeViewer />}
    </div>
  );
}

// ============================================================
// 전송 확인 다이얼로그
// ============================================================
interface ConfirmDialogProps {
  direction: TransferDirection;
  fileNames: string[];
  cncPath?: 'path1' | 'path2' | 'path3';
  onConfirm: () => void;
  onCancel: () => void;
}

function TransferConfirmDialog({ direction, fileNames, cncPath, onConfirm, onCancel }: ConfirmDialogProps) {
  const dirLabel = direction === 'PC_TO_CNC' ? 'PC → CNC' : 'CNC → PC';
  const dirColor = direction === 'PC_TO_CNC' ? 'text-blue-700' : 'text-green-800';

  const displayName = (name: string) => {
    if (direction !== 'CNC_TO_PC') return name;
    if (cncPath === 'path2') return `${name}.P-2`;
    if (cncPath === 'path3') return `${name}.P-3`;
    return `${name}.nc`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-white rounded-lg shadow-xl w-96 max-h-[80vh] flex flex-col border border-slate-300">
        {/* 헤더 */}
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-lg font-semibold text-slate-900">전송 확인</h3>
        </div>

        {/* 본문 */}
        <div className="px-5 py-4 flex-1 min-h-0 overflow-y-auto">
          <div className="mb-4">
            <span className="text-sm text-slate-600">전송 방향: </span>
            <span className={`text-sm font-semibold ${dirColor}`}>{dirLabel}</span>
          </div>
          <div className="text-sm text-slate-600 mb-2">
            선택된 파일 ({fileNames.length}개):
          </div>
          <ul className="space-y-1 max-h-48 overflow-y-auto">
            {fileNames.map((name) => (
              <li key={name} className="flex items-center gap-2 text-sm text-slate-900 font-mono bg-[var(--operator-canvas)] px-3 py-1.5 rounded">
                <svg className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                {displayName(name)}
              </li>
            ))}
          </ul>
        </div>

        {/* 하단 버튼 */}
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            onClick={onConfirm}
            className="px-4 py-2 text-sm text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
          >
            전송 실행
          </button>
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-100 rounded-lg transition-colors"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// 범용 확인 다이얼로그 (다운로드 / 삭제 등)
// ============================================================
interface SimpleConfirmDialogProps {
  title: string;
  description: string;
  fileNames: string[];
  confirmLabel: string;
  confirmColor: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function SimpleConfirmDialog({ title, description, fileNames, confirmLabel, confirmColor, onConfirm, onCancel }: SimpleConfirmDialogProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-white rounded-lg shadow-xl w-96 max-h-[80vh] flex flex-col border border-slate-300">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
        </div>
        <div className="px-5 py-4 flex-1 min-h-0 overflow-y-auto">
          <p className="text-sm text-slate-600 mb-3">{description}</p>
          <div className="text-sm text-slate-600 mb-2">선택된 파일 ({fileNames.length}개):</div>
          <ul className="space-y-1 max-h-48 overflow-y-auto">
            {fileNames.map((name) => (
              <li key={name} className="flex items-center gap-2 text-sm text-slate-900 font-mono bg-[var(--operator-canvas)] px-3 py-1.5 rounded">
                <svg className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                {name}
              </li>
            ))}
          </ul>
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            onClick={onConfirm}
            className={`px-4 py-2 text-sm text-white ${confirmColor} rounded-lg transition-colors`}
          >
            {confirmLabel}
          </button>
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-100 rounded-lg transition-colors"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// PC→CNC 전송 확인 다이얼로그 (O번호 편집 + 중복 체크)
// ============================================================

interface PcToCncEntry {
  fileName: string;
  contentProgramNo: string;  // content에서 파싱한 O번호 (숫자만, ex "7001")
  targetProgramNo: string;   // 실제 전송될 O번호 (사용자 편집 가능)
  isEditing: boolean;
  editingValue: string;
}

function parseOFromFilename(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  const m = base.match(/O?(\d+)/i);
  return m ? m[1].replace(/^0+(\d)/, '$1') : '';
}

function parseOFromContent(content: string): string {
  for (const line of content.split('\n')) {
    const t = line.trim();
    if (!t || t === '%') continue;
    const m = t.match(/^O(\d+)/i);
    if (m) return m[1].replace(/^0+(\d)/, '$1');
    break;
  }
  return '';
}

function formatONo(no: string): string {
  const n = parseInt(no, 10);
  return isNaN(n) ? no : `O${n.toString().padStart(4, '0')}`;
}

interface PcToCncConfirmDialogProps {
  entries: PcToCncEntry[];
  loading: boolean;
  onUpdateEntry: (fileName: string, update: Partial<PcToCncEntry>) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function PcToCncConfirmDialog({ entries, loading, onUpdateEntry, onConfirm, onCancel }: PcToCncConfirmDialogProps) {
  const anyEditing = entries.some((e) => e.isEditing);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-white rounded-lg shadow-xl w-[480px] max-h-[80vh] flex flex-col border border-slate-300">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-lg font-semibold text-slate-900">전송 확인</h3>
          <p className="text-xs text-blue-700 mt-0.5">PC → CNC</p>
        </div>

        <div className="px-5 py-4 flex-1 min-h-0 overflow-y-auto">
          {/* 헤더 행 */}
          <div className="grid grid-cols-[1fr_16px_1fr_56px] gap-2 text-[11px] text-gray-500 mb-2 px-1">
            <span>PC 파일</span>
            <span />
            <span>CNC 저장 번호</span>
            <span />
          </div>

          <div className="space-y-2">
            {entries.map((entry) => (
              <div
                key={entry.fileName}
                className="grid grid-cols-[1fr_16px_1fr_56px] gap-2 items-center bg-[var(--operator-canvas)] rounded px-3 py-2"
              >
                {/* PC 파일명 */}
                <span className="text-sm text-slate-900 font-mono truncate" title={entry.fileName}>
                  {entry.fileName}
                </span>

                {/* 화살표 */}
                <span className="text-gray-500 text-xs text-center">→</span>

                {/* CNC 저장 번호 */}
                {entry.isEditing ? (
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-blue-700 text-sm font-mono shrink-0">O</span>
                    <input
                      type="text"
                      value={entry.editingValue}
                      onChange={(e) =>
                        onUpdateEntry(entry.fileName, { editingValue: e.target.value.replace(/\D/g, '').slice(0, 4) })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter')
                          onUpdateEntry(entry.fileName, { targetProgramNo: entry.editingValue || entry.targetProgramNo, isEditing: false });
                        if (e.key === 'Escape')
                          onUpdateEntry(entry.fileName, { isEditing: false });
                      }}
                      className="w-full bg-slate-100 text-slate-900 font-mono text-sm px-2 py-0.5 rounded border border-blue-500 outline-none"
                      maxLength={4}
                      autoFocus
                    />
                  </div>
                ) : (
                  <span
                    className={`text-sm font-mono ${
                      loading
                        ? 'text-gray-500'
                        : entry.targetProgramNo !== entry.contentProgramNo
                        ? 'text-amber-800'
                        : 'text-green-800'
                    }`}
                  >
                    {loading ? '...' : formatONo(entry.targetProgramNo)}
                  </span>
                )}

                {/* 편집/저장 버튼 */}
                {entry.isEditing ? (
                  <button
                    onClick={() =>
                      onUpdateEntry(entry.fileName, { targetProgramNo: entry.editingValue || entry.targetProgramNo, isEditing: false })
                    }
                    className="text-xs px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded"
                  >
                    저장
                  </button>
                ) : (
                  <button
                    disabled={loading}
                    onClick={() =>
                      onUpdateEntry(entry.fileName, { isEditing: true, editingValue: entry.targetProgramNo })
                    }
                    className="text-xs px-2 py-1 bg-slate-100 hover:bg-slate-100 text-slate-700 rounded disabled:opacity-40"
                  >
                    편집
                  </button>
                )}
              </div>
            ))}
          </div>

          {loading && (
            <p className="text-xs text-gray-500 mt-3 text-center">프로그램 번호 확인 중...</p>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            onClick={onConfirm}
            disabled={loading || anyEditing}
            className="px-4 py-2 text-sm text-white bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg transition-colors"
          >
            전송 실행
          </button>
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-100 rounded-lg transition-colors"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  );
}

function OverwriteConfirmDialog({
  conflicts,
  onConfirm,
  onCancel,
}: {
  conflicts: string[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70">
      <div className="bg-white rounded-lg shadow-xl w-96 flex flex-col border border-red-700">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <svg className="w-5 h-5 text-red-700 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
          <h3 className="text-lg font-semibold text-slate-900">덮어쓰기 확인</h3>
        </div>
        <div className="px-5 py-4">
          <p className="text-sm text-slate-700 mb-3">다음 프로그램이 이미 NC에 존재합니다:</p>
          <div className="flex flex-wrap gap-2 mb-4">
            {conflicts.map((c) => (
              <span key={c} className="px-2 py-1 bg-red-900/40 text-red-800 font-mono text-sm rounded border border-red-700/50">
                {c}
              </span>
            ))}
          </div>
          <p className="text-sm text-amber-800">기존 프로그램을 삭제 후 덮어쓰겠습니까?</p>
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            onClick={onConfirm}
            className="px-4 py-2 text-sm text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
          >
            덮어쓰기
          </button>
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-100 rounded-lg transition-colors"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// 파일 전송 섹션 (2분할: 좌측=CNC, 우측=PC)
// ============================================================
function TransferSection({ machineId, canTransfer }: { machineId: string; canTransfer: boolean }) {
  const uploadInProgress = useRef(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadResults, setUploadResults] = useState<ShareUploadResult[]>([]);
  const user = useAuthStore((state) => state.user);
  const {
    shareFiles,
    cncFiles,
    shareLoading,
    cncLoading,
    cncError,
    cncTimeoutTarget,
    program9000Protection,
    selectedShareFiles,
    selectedCncFiles,
    loadShareFiles,
    loadCncFiles,
    setSelectedShareFiles,
    setSelectedCncFiles,
    startTransfer,
    deleteFromShare,
    loadFileHistory,
    openViewer,
  } = useFileStore();

  const programTransferConfig = useProgramTransferConfig(machineId);
  const pathCount = programTransferConfig?.pathCount || 2;

  const [cncPath, setCncPath] = useState<'path1' | 'path2' | 'path3'>('path1');
  const cncNotice = !cncTimeoutTarget ||
    (cncTimeoutTarget.machineId === machineId && cncTimeoutTarget.pathKey === cncPath)
    ? cncError
    : null;

  // CNC→PC 확인 다이얼로그
  const [confirmDialog, setConfirmDialog] = useState<{
    direction: TransferDirection;
    fileNames: string[];
    cncPath?: 'path1' | 'path2' | 'path3';
  } | null>(null);

  // PC→CNC 확인 다이얼로그 (O번호 편집)
  const [pcToCncConfirm, setPcToCncConfirm] = useState<{
    entries: PcToCncEntry[];
    loading: boolean;
  } | null>(null);

  // 덮어쓰기 2차 확인
  const [overwriteConfirm, setOverwriteConfirm] = useState<{
    conflicts: string[];
    onConfirm: () => void;
  } | null>(null);

  const [downloadConfirm, setDownloadConfirm] = useState<{ fileNames: string[] } | null>(null);
  const [deleteConfirm, setDeleteConfirm]   = useState<{ fileNames: string[] } | null>(null);

  // CNC Path 경로 텍스트
  const cncPathComment = programTransferConfig?.repositoryPaths?.[cncPath]
    ? `${programTransferConfig.repositoryPaths[cncPath]}`
    : `//CNC/${machineId}/${cncPath.toUpperCase()}`;

  const pcPathComment = '//SERVER/share/programs';

  // 초기 로드
  useEffect(() => {
    loadShareFiles();
  }, [loadShareFiles]);

  useEffect(() => {
    if (machineId) loadCncFiles(machineId, cncPath);
  }, [machineId, cncPath, loadCncFiles]);

  useEffect(() => {
    if (!machineId) return;
    return wsClient.onMessage((message) => {
      if (message.type !== 'telemetry') return;
      const payload = message.payload as { machineId?: string; data?: unknown } | undefined;
      if (payload?.machineId !== machineId || !payload.data) return;
      const { cncTimeoutTarget } = useFileStore.getState();
      if (cncTimeoutTarget?.machineId === machineId && cncTimeoutTarget.pathKey === cncPath) {
        useFileStore.setState({ cncError: null, cncTimeoutTarget: null });
      }
    });
  }, [machineId, cncPath]);

  // Path 전환 시 선택 초기화
  useEffect(() => {
    setSelectedCncFiles([]);
  }, [cncPath, setSelectedCncFiles]);

  // → (오른쪽): CNC → PC — 확인 다이얼로그 표시
  const handleTransferRight = useCallback(() => {
    if (selectedCncFiles.length === 0) return;
    setConfirmDialog({ direction: 'CNC_TO_PC', fileNames: selectedCncFiles, cncPath });
  }, [selectedCncFiles, cncPath]);

  // ← (왼쪽): PC → CNC — O번호 파싱 후 확인 다이얼로그
  const handleTransferLeft = useCallback(() => {
    if (selectedShareFiles.length === 0) return;
    const initial: PcToCncEntry[] = selectedShareFiles.map((fileName) => {
      const no = parseOFromFilename(fileName);
      return { fileName, contentProgramNo: no, targetProgramNo: no, isEditing: false, editingValue: '' };
    });
    setPcToCncConfirm({ entries: initial, loading: true });
    void (async () => {
      const results = await Promise.all(
        selectedShareFiles.map(async (fileName) => {
          try {
            const res = await fileApi.readFile('TRANSFER_SHARE', '', fileName);
            const content = (res.success ? (res.data as { content?: string })?.content : null) ?? '';
            const no = parseOFromContent(content) || parseOFromFilename(fileName);
            return { fileName, no };
          } catch {
            return { fileName, no: parseOFromFilename(fileName) };
          }
        })
      );
      setPcToCncConfirm((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              entries: prev.entries.map((e) => {
                const r = results.find((r) => r.fileName === e.fileName);
                return r ? { ...e, contentProgramNo: r.no, targetProgramNo: r.no } : e;
              }),
            }
          : null
      );
    })();
  }, [selectedShareFiles]);

  // PC→CNC 전송 실행 (중복 체크 → 필요 시 2차 다이얼로그)
  const handleConfirmPcToCnc = useCallback(() => {
    if (!pcToCncConfirm) return;
    const entries = pcToCncConfirm.entries;
    const protectedTarget = entries.find((entry) => {
      const number = Number(entry.targetProgramNo.replace(/^O/i, ''));
      return number >= 9000 && number <= 9999 && program9000Protection !== 'unprotected';
    });
    if (protectedTarget) {
      alert(`${formatONo(protectedTarget.targetProgramNo)}은 파라미터 3202#4(NE9) 보호 상태이므로 전송할 수 없습니다.`);
      return;
    }
    const targetProgramNos: Record<string, string> = {};
    entries.forEach((e) => { targetProgramNos[e.fileName] = e.targetProgramNo; });

    const conflicts = entries.filter((e) => {
      const targetNum = parseInt(e.targetProgramNo.replace(/^O/i, ''), 10);
      return !isNaN(targetNum) && cncFiles.some((f) => {
        const cncNum = parseInt((f.programNo ?? f.name ?? '').replace(/^O/i, ''), 10);
        return cncNum === targetNum;
      });
    });

    const doTransfer = (overwrite: boolean) => {
      const userName = user?.username || 'unknown';
      const pathNo = cncPath === 'path2' ? 2 : cncPath === 'path3' ? 3 : 1;
      startTransfer('PC_TO_CNC', entries.map((e) => e.fileName), machineId, userName, pathNo, targetProgramNos, overwrite);
      setPcToCncConfirm(null);
      setOverwriteConfirm(null);
    };

    if (conflicts.length > 0) {
      setOverwriteConfirm({
        conflicts: conflicts.map((e) => formatONo(e.targetProgramNo)),
        onConfirm: () => doTransfer(true),
      });
      return;
    }
    doTransfer(false);
  }, [pcToCncConfirm, cncFiles, cncPath, machineId, startTransfer, user, program9000Protection]);

  // CNC→PC 확인 다이얼로그에서 전송 실행
  const handleConfirmTransfer = useCallback(() => {
    if (!confirmDialog) return;
    const userName = user?.username || 'unknown';
    const pathNo = confirmDialog.cncPath === 'path2' ? 2 : confirmDialog.cncPath === 'path3' ? 3 : 1;
    startTransfer(confirmDialog.direction, confirmDialog.fileNames, machineId, userName, pathNo);
    setConfirmDialog(null);
  }, [confirmDialog, machineId, startTransfer, user]);

  const handleShareUpload = useCallback(async (files: File[]) => {
    if (!canTransfer || uploadInProgress.current) return;
    uploadInProgress.current = true;
    setUploadBusy(true);
    setUploadResults([]);
    try {
      setUploadResults(await uploadShareBatch(files, file => fileApi.uploadShareFile(file, machineId)));
      await Promise.allSettled([loadShareFiles(), loadFileHistory()]);
    } finally {
      uploadInProgress.current = false;
      setUploadBusy(false);
    }
  }, [canTransfer, loadShareFiles, loadFileHistory, machineId]);

  const handleShareDelete = useCallback((fileNames: string[]) => {
    setDeleteConfirm({ fileNames });
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!deleteConfirm) return;
    deleteFromShare(deleteConfirm.fileNames, machineId);
    setDeleteConfirm(null);
  }, [deleteConfirm, deleteFromShare, machineId]);

  const execDownload = useCallback(async (fileNames: string[]) => {
    for (const fileName of fileNames) {
      try {
        const res = await fileApi.readFile('TRANSFER_SHARE', '', fileName);
        if (!res.success) {
          const errMsg = (res as { error?: { message?: string } }).error?.message ?? '파일 읽기 실패';
          alert(`다운로드 실패: ${fileName}\n${errMsg}`);
          continue;
        }
        const content = (res.data as { content?: string })?.content ?? '';
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 100);
      } catch {
        console.error(`Download failed: ${fileName}`);
      }
    }
  }, []);

  const handleShareDownload = useCallback((fileNames: string[]) => {
    setDownloadConfirm({ fileNames });
  }, []);

  const handleConfirmDownload = useCallback(async () => {
    if (!downloadConfirm) return;
    setDownloadConfirm(null);
    await execDownload(downloadConfirm.fileNames);
  }, [downloadConfirm, execDownload]);

  const handleShareDoubleClick = useCallback(async (file: FileEntry) => {
    openViewer(file.name, '파일을 읽는 중...', false, 'TRANSFER_SHARE', machineId);
    try {
      const res = await fileApi.readFile('TRANSFER_SHARE', '', file.name);
      if (!res.success) {
        const fallback = MOCK_GCODE_CONTENT[file.name] ?? '';
        openViewer(file.name, fallback || `오류: ${(res as { error?: { message?: string } }).error?.message ?? '파일 읽기 실패'}`, false, 'TRANSFER_SHARE', machineId);
        return;
      }
      const content = (res.data as { content?: string })?.content ?? '';
      openViewer(file.name, content || '(내용 없음)', false, 'TRANSFER_SHARE', machineId);
    } catch {
      const fallback = MOCK_GCODE_CONTENT[file.name] ?? '';
      openViewer(file.name, fallback || '파일을 읽을 수 없습니다', false, 'TRANSFER_SHARE', machineId);
    }
  }, [openViewer, machineId]);

  const handleCncDoubleClick = useCallback(async (file: FileEntry) => {
    const match = file.name.match(/O?(\d+)/i);
    if (!match) return;
    const programNo = parseInt(match[1], 10);
    const pathNo = cncPath === 'path2' ? 2 : cncPath === 'path3' ? 3 : 1;

    openViewer(file.name, '프로그램을 읽는 중...', true, 'CNC_LOCAL', machineId);
    const res = await fileApi.readCncProgram(machineId, programNo, pathNo);
    if (!res.success) {
      openViewer(file.name, `오류: ${res.error?.message ?? '프로그램 읽기 실패'}`, true, 'CNC_LOCAL', machineId);
      return;
    }
    const content = (res.data as { content?: string })?.content ?? '';
    openViewer(file.name, content || '(내용 없음)', true, 'CNC_LOCAL', machineId);
  }, [openViewer, machineId, cncPath]);

  const pathTabs: { key: 'path1' | 'path2' | 'path3'; label: string }[] = [
    { key: 'path1', label: 'PATH1' },
    { key: 'path2', label: 'PATH2' },
  ];
  if (pathCount >= 3) {
    pathTabs.push({ key: 'path3', label: 'PATH3' });
  }

  // Path 선택 탭 (headerSlot으로 FileListPanel 헤더에 삽입)
  const cncPathSlot = (
    <div className="flex items-center gap-1">
      {pathTabs.map((tab) => (
        <button
          key={tab.key}
          onClick={() => setCncPath(tab.key)}
          className={`px-2 py-0.5 text-[10px] font-semibold rounded transition-colors ${
            cncPath === tab.key
              ? 'bg-blue-600 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-100'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-3 max-lg:portrait:min-h-0">
      {uploadBusy && <p role="status" className="text-xs text-slate-600">공유 저장소에 업로드 중…</p>}
      {uploadResults.length > 0 && (
        <details className="shrink-0 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          <summary role="status" className="cursor-pointer">
            업로드 완료 {uploadResults.filter(result => result.ok).length}개 · 실패 {uploadResults.filter(result => !result.ok).length}개
          </summary>
          <ul className="mt-1 max-h-24 space-y-1 overflow-auto break-all">
            {uploadResults.map((result, index) => (
              <li key={index} className={result.ok ? '' : 'text-red-700'}>
                {result.name} · {result.ok ? '완료' : result.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {/* 2분할 패널: 좌 5 : 우 5 */}
      <div className="flex-[4_1_0%] grid grid-cols-[1fr_auto_1fr] gap-0 min-h-0 max-lg:portrait:grid-cols-1 max-lg:portrait:grid-rows-[minmax(18rem,auto)_auto_minmax(18rem,auto)] max-lg:portrait:gap-3">
        {/* 좌측: CNC 프로그램 */}
        <FileListPanel
          title={`CNC (${machineId})`}
          files={cncFiles}
          isLoading={cncLoading}
          selectable={canTransfer}
          selectedFiles={selectedCncFiles}
          onSelectFiles={setSelectedCncFiles}
          onRefresh={() => loadCncFiles(machineId, cncPath)}
          onDoubleClick={handleCncDoubleClick}
          pathComment={cncPathComment}
          headerSlot={cncPathSlot}
          lockMessage={cncNotice ?? undefined}
          emptyMessage="새로고침(↺) 버튼을 눌러 재시도하거나 Agent 상태를 확인하세요"
          readOnly
          showComment
          className="max-lg:portrait:min-h-[18rem]"
        />

        {/* 중앙: 전송 화살표 */}
        <TransferArrows
          canTransferRight={selectedCncFiles.length > 0}
          canTransferLeft={selectedShareFiles.length > 0}
          onTransferRight={handleTransferRight}
          onTransferLeft={handleTransferLeft}
          disabled={!canTransfer}
        />

        {/* 우측: PC 공용 저장소 */}
        <FileListPanel
          title="PC 공용 저장소"
          files={shareFiles}
          isLoading={shareLoading}
          selectable={canTransfer}
          selectedFiles={selectedShareFiles}
          onSelectFiles={setSelectedShareFiles}
          onRefresh={loadShareFiles}
          onDoubleClick={handleShareDoubleClick}
          onDownload={handleShareDownload}
          onDelete={canTransfer ? handleShareDelete : undefined}
          onUpload={canTransfer ? handleShareUpload : undefined}
          uploadBusy={uploadBusy}
          pathComment={pcPathComment}
          showComment
          showActualFileName
          className="max-lg:portrait:min-h-[18rem]"
        />
      </div>

      {/* 전송 큐 */}
      <div className="flex-1 min-h-[4rem] overflow-hidden">
        <TransferQueuePanel />
      </div>

      {/* PC→CNC O번호 편집 확인 다이얼로그 */}
      {pcToCncConfirm && (
        <PcToCncConfirmDialog
          entries={pcToCncConfirm.entries}
          loading={pcToCncConfirm.loading}
          onUpdateEntry={(fileName, update) =>
            setPcToCncConfirm((prev) =>
              prev
                ? { ...prev, entries: prev.entries.map((e) => (e.fileName === fileName ? { ...e, ...update } : e)) }
                : null
            )
          }
          onConfirm={handleConfirmPcToCnc}
          onCancel={() => setPcToCncConfirm(null)}
        />
      )}

      {/* 덮어쓰기 2차 확인 다이얼로그 */}
      {overwriteConfirm && (
        <OverwriteConfirmDialog
          conflicts={overwriteConfirm.conflicts}
          onConfirm={overwriteConfirm.onConfirm}
          onCancel={() => setOverwriteConfirm(null)}
        />
      )}

      {/* CNC→PC 전송 확인 다이얼로그 */}
      {confirmDialog && (
        <TransferConfirmDialog
          direction={confirmDialog.direction}
          fileNames={confirmDialog.fileNames}
          cncPath={confirmDialog.cncPath}
          onConfirm={handleConfirmTransfer}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {/* 다운로드 확인 다이얼로그 */}
      {downloadConfirm && (
        <SimpleConfirmDialog
          title="내 PC로 저장"
          description="선택한 파일을 PC로 다운로드합니다."
          fileNames={downloadConfirm.fileNames}
          confirmLabel="다운로드"
          confirmColor="bg-green-600 hover:bg-green-700"
          onConfirm={handleConfirmDownload}
          onCancel={() => setDownloadConfirm(null)}
        />
      )}

      {/* 삭제 확인 다이얼로그 */}
      {deleteConfirm && (
        <SimpleConfirmDialog
          title="파일 삭제"
          description="삭제된 파일은 복구할 수 없습니다."
          fileNames={deleteConfirm.fileNames}
          confirmLabel="삭제"
          confirmColor="bg-red-600 hover:bg-red-700"
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}
    </div>
  );
}

// ============================================================
// 백업 섹션 (기존 로직 유지)
// ============================================================
function BackupSection({ machineId, canTransfer }: { machineId: string; canTransfer: boolean }) {
  const machines = useMachineStore((state) => state.machines);
  const machineKey = machines.map((m) => `${m.machineId}\u0000${m.name}`).join('\u0001');
  const machineOptions = useMemo(
    () => machineKey ? machineKey.split('\u0001').map((row) => { const [id, name] = row.split('\u0000'); return { id, name }; }) : [],
    [machineKey],
  );
  const [filter, setFilter] = useState('');
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [retention, setRetention] = useState<{ days: number; keepLatest: number }>({ days: 30, keepLatest: 3 });
  const [live, setLive] = useState<Record<string, BackupLiveProgress>>({});
  const [backupType, setBackupType] = useState<BackupRecord['type']>('FULL');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadBackups = useCallback(async () => {
    try {
      const response = await backupApi.getAll(filter || undefined);
      if (response.success && response.data) {
        const d = response.data as { items?: BackupRecord[]; retentionDays?: number; keepLatest?: number };
        setBackups(d.items ?? []);
        if (d.retentionDays && d.keepLatest) setRetention({ days: d.retentionDays, keepLatest: d.keepLatest });
      }
    } catch (err) {
      console.error('Failed to load backups:', err);
    }
  }, [filter]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  // WS: 진행률은 화면 상태만 갱신, 완료/실패는 이력 재조회
  const loadBackupsRef = useRef(loadBackups);
  loadBackupsRef.current = loadBackups;
  useEffect(() => {
    return wsClient.onMessage((msg) => {
      if (msg.type === 'backup_progress') {
        const p = msg.payload as ({ backupId?: string } & BackupLiveProgress) | undefined;
        if (p?.backupId) {
          const { backupId, ...progress } = p;
          setLive((current) => ({ ...current, [backupId]: progress }));
        }
      }
      if (msg.type === 'backup_completed' || msg.type === 'backup_failed') {
        const p = msg.payload as { backupId?: string; errorMessage?: string; errorCode?: string } | undefined;
        if (p?.backupId) setLive(({ [p.backupId!]: _done, ...rest }) => rest);
        void loadBackupsRef.current();
        if (msg.type === 'backup_failed') setError(p?.errorMessage || p?.errorCode || '백업 처리 중 오류가 발생했습니다');
      }
    });
  }, []);

  const handleBackup = async () => {
    if (!machineId) return;
    setError(null);
    setSuccess(null);
    setIsLoading(true);
    try {
      const response = await backupApi.create(machineId, backupType);
      if (response.success) {
        setSuccess(`${machineId} 백업 시작됨`);
        void loadBackups();
      } else {
        setError(response.error?.message || '백업 실패');
      }
    } catch {
      setError('서버 연결 오류');
    } finally {
      setIsLoading(false);
    }
  };

  const handleBackupDownload = async (backupId: string, fileName: string) => {
    try {
      const response = await backupApi.download(backupId);
      if (response.success && response.data) {
        const blob = new Blob([response.data as ArrayBuffer]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        setError('백업 파일을 찾을 수 없습니다 (보관 기한이 지나 삭제되었을 수 있습니다)');
        void loadBackups();
      }
    } catch {
      setError('백업 다운로드 실패');
    }
  };

  return (
    <div className="space-y-6">
      {/* Messages */}
      {error && (
        <div className="p-3 bg-red-50 text-red-700 rounded-lg">{error}</div>
      )}
      {success && (
        <div className="p-3 bg-green-50 text-green-800 rounded-lg">{success}</div>
      )}

      {/* Create Backup */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold text-slate-900 mb-4">
          새 백업 생성 {machineId && <span className="ml-1 text-sm font-normal text-slate-600">· {machineId}</span>}
        </h2>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              백업 유형
            </label>
            <select
              value={backupType}
              onChange={(e) => setBackupType(e.target.value as typeof backupType)}
              className="px-3 py-2 border border-slate-300 rounded-lg bg-slate-100 text-slate-900"
            >
              <option value="FULL">전체 백업</option>
              <option value="PCODE">P코드 리스트 (CSV)</option>
              <option value="MACRO">커스텀 변수</option>
              <option value="PMC">PMC 파라미터</option>
              <option value="PARAMETER">파라미터</option>
              <option value="PROGRAM">프로그램</option>
              <option value="SRAM">SRAM 정비 백업</option>
            </select>
            {backupType === "SRAM" && <p className="mt-2 text-xs text-slate-600">현장에서 비상정지 상태를 확인한 뒤 실행하세요.</p>}
          </div>
          <button
            onClick={handleBackup}
            disabled={!canTransfer || isLoading || !machineId}
            className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-gray-600 disabled:cursor-not-allowed"
          >
            {isLoading ? '요청 중...' : '백업 시작'}
          </button>
        </div>
      </div>

      {/* Backup History (all machines) */}
      <div className="bg-white rounded-lg shadow p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">백업 이력</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              생성 후 {retention.days}일 보관 · 호기·유형별 최근 {retention.keepLatest}개는 기한 없이 보관
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            호기
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="px-2 py-1.5 border border-slate-300 rounded-lg bg-slate-100 text-slate-900"
            >
              <option value="">전체</option>
              {machineOptions.map((m) => (
                <option key={m.id} value={m.id}>{m.name ? `${m.name} (${m.id})` : m.id}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">호기</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">유형</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">파일명</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">크기 / 진행</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">생성일</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">보관 기한</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">생성자</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-slate-600">작업</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                    백업 이력이 없습니다
                  </td>
                </tr>
              ) : (
                backups.map((backup) => (
                  <tr key={backup.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-sm text-slate-900 whitespace-nowrap">
                      <div className="font-medium">{backup.machineName ?? backup.machineId}</div>
                      {backup.machineName && <div className="text-xs text-slate-500">{backup.machineId}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <BackupTypeBadge type={backup.type} />
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-900 break-all">
                      {backup.fileName}
                    </td>
                    <td className="px-3 py-2 text-sm text-slate-600 whitespace-nowrap">
                      {backup.status === 'PARTIAL' ? '부분 완료 · ' + formatFileSize(backup.fileSize) : backup.status === 'COMPLETED' ? formatFileSize(backup.fileSize) : (
                        <BackupProgressStatus backup={backup} live={live[backup.id]} />
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-slate-600 whitespace-nowrap">
                      {new Date(backup.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-sm whitespace-nowrap">
                      <RetentionCell backup={backup} keepLatest={retention.keepLatest} />
                    </td>
                    <td className="px-3 py-2 text-sm text-slate-600">
                      {backup.createdBy}
                    </td>
                    <td className="px-3 py-2">
                      {canTransfer && ['COMPLETED', 'PARTIAL'].includes(backup.status) ? (
                        <button
                          onClick={() => handleBackupDownload(backup.id, backup.fileName)}
                          className="text-blue-700 hover:text-blue-500 text-sm"
                        >
                          다운로드
                        </button>
                      ) : (
                        <span className="text-gray-600 text-sm">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function RetentionCell({ backup, keepLatest }: { backup: BackupRecord; keepLatest: number }) {
  if (backup.status === 'PENDING' || backup.status === 'IN_PROGRESS') return <span className="text-slate-500">—</span>;
  if (backup.kept) {
    return <span className="text-emerald-700" title={`호기·유형별 최근 ${keepLatest}개는 기한 없이 보관됩니다. 새 백업이 생기면 생성일 기준 기한이 적용됩니다.`}>보관 유지</span>;
  }
  if (!backup.expiresAt) return <span className="text-slate-500">—</span>;
  const expires = new Date(backup.expiresAt);
  const daysLeft = Math.ceil((expires.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  const date = `${expires.getFullYear()}-${String(expires.getMonth() + 1).padStart(2, '0')}-${String(expires.getDate()).padStart(2, '0')}`;
  return (
    <span className={daysLeft <= 7 ? 'text-amber-800' : 'text-slate-600'} title={expires.toLocaleString()}>
      ~{date}{daysLeft <= 7 && <span className="ml-1 text-xs">({Math.max(0, daysLeft)}일 남음)</span>}
    </span>
  );
}

// ── Helper ──
function BackupTypeBadge({ type }: { type: string }) {
  const styles: Record<string, string> = {
    FULL: 'bg-purple-900/30 text-purple-400',
    SRAM: 'bg-blue-50 text-blue-700',
    PARAMETER: 'bg-green-50 text-green-800',
    PROGRAM: 'bg-orange-50 text-orange-800',
  };
  return (
    <span className={`px-2 py-1 rounded text-xs font-medium ${styles[type] || styles.FULL}`}>
      {({ SRAM: 'SRAM 정비 백업', FULL: '전체 백업', PROGRAM: '프로그램', PCODE: 'P코드', PARAMETER: 'CNC 파라미터', MACRO: '커스텀 변수', PMC: 'PMC 파라미터' } as Record<string, string>)[type] ?? type}
    </span>
  );
}

// Real progress from the Agent (stage weights by read time) plus a slow fill between reports, paced by the
// median duration of earlier backups of the same machine and type. The bar never runs more than a few points
// ahead of the reported progress, never moves backwards, and only the list refresh after completion ends it.
function BackupProgressStatus({ backup, live }: { backup: BackupRecord; live?: BackupLiveProgress }) {
  const progress = live ?? backup.progress;
  const actual = Math.min(99, Math.max(0, progress?.percent ?? 0));
  const startedAt = new Date(backup.createdAt).getTime();
  const expectedMs = backup.expectedMs ?? null;
  const [shown, setShown] = useState(actual);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (backup.status === 'FAILED') return;
    const timer = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      setShown((previous) => {
        const ceiling = Math.min(97, actual + 6);
        const estimate = expectedMs ? ((at - startedAt) / expectedMs) * 100 : ceiling;
        const goal = Math.max(actual, Math.min(ceiling, estimate));
        return Math.max(previous, actual, previous + (goal - previous) * 0.08);
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [actual, expectedMs, startedAt, backup.status]);

  if (backup.status === 'FAILED') {
    return <span className="text-xs text-red-700" title={backup.errorMessage}>실패{backup.errorMessage ? ` · ${backup.errorMessage}` : ''}</span>;
  }

  const percent = Math.floor(Math.max(shown, actual));
  const stage = progress?.stage
    ? `${progress.stage}${progress.total ? ` ${progress.done ?? 0}/${progress.total}` : ''}`
    : 'Agent 응답 대기';
  const remainingMs = expectedMs ? expectedMs - (now - startedAt) : null;
  const remaining = remainingMs == null ? '' : remainingMs > 1500 ? ` · 약 ${Math.ceil(remainingMs / 1000)}초 남음` : ' · 마무리 중';

  return (
    <div className="min-w-[11rem] max-w-[15rem]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-800 mb-1">
        <span className="truncate" title={stage}>{stage}{remaining}</span>
        <span className="tabular-nums">{percent}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
        <div className="h-full rounded-full bg-yellow-500 transition-[width] duration-300 ease-linear" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
