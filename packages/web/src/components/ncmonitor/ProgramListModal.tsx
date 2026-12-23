// ProgramListModal — CNC 메모리 프로그램 리스트 + 선택
// LIST 버튼 클릭 시 오버레이로 표시
// 버튼바 좌측: [PATH1][PATH2] 계통 선택 / 우측: [열기][선택]

import { Fragment, useState, useEffect, useCallback } from 'react';
import { GCodeLine } from '../filemanager/GCodeLine';
import { commandApi } from '../../lib/api';
import { PagePortal } from '../PagePortal';
import { CopyGuard } from '../CopyGuard';
import { FileSize } from '../FileSize';

interface ProgramEntry {
  programNo: string;   // "O0001"
  comment:   string;
  size?:     number;
  isProtected?: boolean;
}

interface ProgramListModalProps {
  machineId:  string;
  activePath: 1 | 2;
  onClose:    () => void;
}

type ModalView = 'list' | 'content';

function FileIcon() {
  return (
    <svg className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

export function ProgramListModal({ machineId, activePath, onClose }: ProgramListModalProps) {
  const [selectedPath,    setSelectedPath]    = useState<1 | 2>(activePath);
  const [view,            setView]            = useState<ModalView>('list');
  const [programs,        setPrograms]        = useState<ProgramEntry[]>([]);
  const [highlighted,     setHighlighted]     = useState<string | null>(null);
  const [openedProgram,   setOpenedProgram]   = useState<string | null>(null);
  const [programContent,  setProgramContent]  = useState<string>('');
  const [loading,         setLoading]         = useState(false);
  const [error,           setError]           = useState<string | null>(null);
  const [selecting,       setSelecting]       = useState(false);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await commandApi.sendAndWait(machineId, 'LIST_PROGRAMS', { path: selectedPath }, 15_000);
      if (res.success) {
        const progs = (res.data?.result as { programs?: ProgramEntry[] })?.programs ?? [];
        setPrograms(progs);
      } else {
        setError(res.data?.errorMessage ?? '목록 조회 실패');
      }
    } catch {
      setError('목록 조회 중 오류 발생');
    } finally {
      setLoading(false);
    }
  }, [machineId, selectedPath]);

  useEffect(() => { void fetchList(); }, [fetchList]);

  const handlePathChange = (path: 1 | 2) => {
    if (path === selectedPath) return;
    setSelectedPath(path);
    setView('list');
    setHighlighted(null);
    setOpenedProgram(null);
    setProgramContent('');
    setError(null);
  };

  const openProgram = async (programNo: string) => {
    if (programs.find((program) => program.programNo === programNo)?.isProtected) return;
    setLoading(true);
    setError(null);
    try {
      const res = await commandApi.sendAndWait(machineId, 'DOWNLOAD_PROGRAM', {
        fileName: programNo,
        path: selectedPath,
      }, 20_000);
      if (res.success) {
        const content = (res.data?.result as { content?: string })?.content ?? '';
        setOpenedProgram(programNo);
        setProgramContent(content);
        setView('content');
      } else {
        setError(res.data?.errorMessage ?? '프로그램 읽기 실패');
      }
    } catch {
      setError('프로그램 읽기 중 오류 발생');
    } finally {
      setLoading(false);
    }
  };

  const selectProgram = async (programNo?: string) => {
    const target = programNo ?? (view === 'content' ? openedProgram : highlighted);
    if (!target) return;
    if (programs.find((program) => program.programNo === target)?.isProtected) return;
    const oNo = parseInt(target.replace(/^O0*/, '') || '0', 10);
    if (oNo === 0) return;
    setSelecting(true);
    try {
      await commandApi.sendAndWait(machineId, 'SEARCH_PROGRAM', { programNo: oNo, path: selectedPath }, 10_000);
    } finally {
      setSelecting(false);
    }
    onClose();
  };

  const backToList = () => {
    setView('list');
    setOpenedProgram(null);
    setProgramContent('');
    setError(null);
  };

  const pathLabel = selectedPath === 1 ? 'PATH1 (MAIN)' : 'PATH2 (SUB)';
  const highlightedProgram = programs.find((program) => program.programNo === highlighted);
  const canOpen   = view === 'list' && highlighted !== null && !highlightedProgram?.isProtected && !loading;
  const canSelect = !selecting && (
    (view === 'list' && highlighted !== null && !highlightedProgram?.isProtected) ||
    (view === 'content' && openedProgram !== null)
  );

  return (
    <PagePortal>
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-[var(--operator-canvas)] border border-slate-200 rounded-lg shadow-2xl flex flex-col w-[800px] max-w-[92vw] h-[600px] max-h-[85dvh]">

        {/* ── 헤더: PATH 표시 + X ── */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 shrink-0">
          <span className="text-cyan-800 text-sm font-semibold">{pathLabel}</span>
          <button
            onClick={onClose}
            className="text-slate-600 hover:text-slate-900 transition-colors p-1 rounded hover:bg-slate-100"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ── 버튼바 ── */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200 shrink-0 bg-white/50">
          {/* 좌측: Path 선택(list) 또는 뒤로(content) */}
          <div className="flex items-center gap-2">
            {view === 'list' ? (
              <div className="flex gap-1">
                {([1, 2] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => handlePathChange(p)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
                      selectedPath === p
                        ? 'border border-[var(--operator-accent)] bg-[var(--operator-accent)] text-white'
                        : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    PATH{p}
                  </button>
                ))}
              </div>
            ) : (
              <button
                onClick={backToList}
                className="flex items-center gap-1 text-xs text-slate-700 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                뒤로
              </button>
            )}
          </div>
          {/* 우측: 열기 / 선택 */}
          <div className="flex gap-2">
            {view === 'list' && (
              <button
                disabled={!canOpen}
                onClick={() => highlighted && void openProgram(highlighted)}
                className="px-3 py-1 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                열기
              </button>
            )}
            <button
              disabled={!canSelect}
              onClick={() => void selectProgram()}
              className="px-3 py-1 text-xs font-medium rounded border border-[var(--operator-accent)] bg-[var(--operator-accent)] text-white enabled:hover:brightness-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {selecting ? '선택 중...' : '선택'}
            </button>
          </div>
        </div>

        {/* ── 본문 ── */}
        <div className="flex-1 min-h-0 overflow-hidden">

          {/* 로딩 */}
          {loading && (
            <div className="flex items-center justify-center h-full text-slate-600 text-sm gap-2">
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
              조회 중...
            </div>
          )}

          {/* 에러 */}
          {!loading && error && (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-red-400 text-sm px-4">
              <span>{error}</span>
              <button onClick={() => void fetchList()} className="text-xs px-3 py-1 bg-slate-100 rounded hover:bg-slate-100">
                재시도
              </button>
            </div>
          )}

          {/* 리스트 뷰 */}
          {!loading && !error && view === 'list' && (
            <div className="overflow-y-auto overscroll-contain h-full font-mono text-xs">
              {programs.length === 0 ? (
                <div className="flex items-center justify-center h-full text-gray-500">프로그램 없음</div>
              ) : (
                <table className="w-full">
                  <thead className="sticky top-0 bg-white border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-1.5 text-slate-600 font-medium">프로그램 / 코멘트</th>
                      <th className="text-right px-3 py-1.5 text-slate-600 font-medium w-24">크기</th>
                    </tr>
                  </thead>
                  <tbody>
                    {programs.map((p) => (
                      <tr
                        key={p.programNo}
                        onClick={() => { if (!p.isProtected) setHighlighted(p.programNo); }}
                        onDoubleClick={() => { if (!p.isProtected) void openProgram(p.programNo); }}
                        style={{ height: '30px' }}
                        title={p.isProtected ? '파라미터 3202#4(NE9)로 보호된 9000번대 프로그램' : undefined}
                        className={`border-b border-slate-200 transition-colors ${p.isProtected ? 'cursor-not-allowed bg-white/60 opacity-45' : 'cursor-pointer hover:bg-slate-100/50'} ${
                          highlighted === p.programNo ? 'bg-[var(--operator-accent-soft)] border-slate-200' : ''
                        }`}
                      >
                        <td className="px-3">
                          <div className={`flex items-center gap-1.5 font-mono font-semibold ${p.isProtected ? 'text-gray-500' : 'text-slate-900'}`}>
                            <FileIcon />
                            <span>{p.programNo}{p.comment ? <span className="ml-1.5 font-normal text-slate-700">({p.comment})</span> : null}{p.isProtected ? <span className="ml-2 text-[10px] font-medium text-[#8a6420]">🔒 보호</span> : null}</span>
                          </div>
                        </td>
                        <td className="px-3 text-gray-500 text-right tabular-nums">
                          <FileSize bytes={p.size} empty="—" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* 프로그램 내용 뷰 (읽기 전용) */}
          {!loading && !error && view === 'content' && (
            <CopyGuard className="h-full overflow-auto overscroll-contain program-surface p-4">
              <div className="text-[color:var(--operator-ink)] text-xs font-semibold mb-2 font-mono">{openedProgram}</div>
              <pre className="text-slate-700 font-mono text-xs leading-5 whitespace-pre-wrap">
                {programContent.split('\n').map((line, index) => (
                  <Fragment key={index}>{index > 0 && '\n'}<GCodeLine text={line} /></Fragment>
                ))}
              </pre>
            </CopyGuard>
          )}
        </div>

        {/* 하단 상태바 — 콘텐츠 뷰에서만 표시 */}
        {view === 'content' && !loading && !error && (
          <div className="flex items-center justify-between px-4 py-1.5 border-t border-slate-200 text-xs text-gray-500 shrink-0">
            <span>{programContent.split('\n').length} lines</span>
            <div className="flex items-center gap-3">
              <span className="text-yellow-500">읽기 전용</span>
              <span>UTF-8</span>
            </div>
          </div>
        )}
      </div>
    </div>
    </PagePortal>
  );
}
