// FileListPanel - 재사용 가능한 파일 목록 패널 (다크 테마)
// Scheduler 저장소, Transfer 좌/우 패널에서 공용 사용

import type { ReactNode } from 'react';
import { useRef } from 'react';
import type { FileEntry } from '../../stores/fileStore';

// 파일 행 높이(px)
const ROW_HEIGHT_PX = 30;

interface FileListPanelProps {
  title: string;
  files: FileEntry[];
  isLoading: boolean;
  readOnly?: boolean;
  selectable?: boolean;
  selectedFiles?: string[];
  onSelectFiles?: (names: string[]) => void;
  onRefresh: () => void;
  onDoubleClick?: (file: FileEntry) => void;
  onDelete?: (names: string[]) => void;
  onDownload?: (names: string[]) => void;
  onUpload?: (files: File[]) => void;
  uploadBusy?: boolean;
  lockMessage?: string;
  emptyMessage?: string;
  pathComment?: string;
  headerSlot?: ReactNode;
  className?: string;
  /** 프로그램 번호 옆에 코멘트 표시 (크기/수정일 컬럼은 항상 표시) */
  showComment?: boolean;
  /** 코멘트 표시 시 프로그램 번호 대신 실제 파일명 표시 */
  showActualFileName?: boolean;
}

function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '--';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// CNC dates arrive as CNC local time without an offset; both parse as local wall-clock time.
// Other years show the date only, so old system programs stay readable in the narrow column.
function formatDate(iso?: string | null): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (value: number) => String(value).padStart(2, '0');
  if (d.getFullYear() !== new Date().getFullYear()) return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function FileListPanel({
  title,
  files,
  isLoading,
  readOnly,
  selectable,
  selectedFiles = [],
  onSelectFiles,
  onRefresh,
  onDoubleClick,
  onDelete,
  onDownload,
  onUpload,
  uploadBusy = false,
  lockMessage,
  emptyMessage,
  pathComment,
  headerSlot,
  className,
  showComment = false,
  showActualFileName = false,
}: FileListPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  const selectableFiles = sorted.filter((file) => !file.isProtected);
  const allSelected = selectableFiles.length > 0 && selectableFiles.every((file) => selectedFiles.includes(file.name));

  const handleSelectAll = (checked: boolean) => {
    onSelectFiles?.(checked ? selectableFiles.map((file) => file.name) : []);
  };

  const handleToggle = (name: string, checked: boolean) => {
    if (files.find((file) => file.name === name)?.isProtected) return;
    if (checked) {
      onSelectFiles?.([...selectedFiles, name]);
    } else {
      onSelectFiles?.(selectedFiles.filter((n) => n !== name));
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length && !uploadBusy) onUpload?.(files);
  };

  return (
    <div className={`flex flex-col bg-white rounded-lg shadow overflow-hidden ${className || ''}`}>
      {/* 헤더 - 고정 높이 h-10 */}
      <div className="flex items-center justify-between px-3 h-10 bg-white border-b border-slate-200 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">{title}</span>
          {headerSlot}
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={onRefresh}
            className="p-1.5 text-slate-600 hover:text-blue-400 hover:bg-slate-100 rounded transition-colors"
            title="새로고침"
          >
            <RefreshIcon />
          </button>
          {onUpload && !readOnly && (
            <>
              <button
                onClick={handleUploadClick}
                disabled={uploadBusy}
                className="p-1.5 text-slate-600 hover:text-green-400 hover:bg-slate-100 rounded transition-colors"
                title="파일 업로드 (복수 선택 가능)"
              >
                <UploadIcon />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".nc,.txt,.prg,.cnc"
                onChange={handleFileChange}
                className="hidden"
              />
            </>
          )}
          {onDownload && selectedFiles.length > 0 && (
            <button
              onClick={() => onDownload(selectedFiles)}
              className="p-1.5 text-slate-600 hover:text-green-400 hover:bg-slate-100 rounded transition-colors"
              title="내 PC로 저장"
            >
              <DownloadIcon />
            </button>
          )}
          {onDelete && !readOnly && selectedFiles.length > 0 && (
            <button
              onClick={() => onDelete(selectedFiles)}
              className="p-1.5 text-slate-600 hover:text-red-400 hover:bg-slate-100 rounded transition-colors"
              title="삭제"
            >
              <DeleteIcon />
            </button>
          )}
        </div>
      </div>

      {/* 경로 코멘트 */}
      {pathComment && (
        <div className="px-3 py-1.5 text-xs font-mono text-slate-600 bg-slate-50 border-b border-slate-200 truncate flex-shrink-0">
          {pathComment}
        </div>
      )}

      {/* 잠금 메시지 */}
      {lockMessage && (
        <div className="px-3 py-1.5 text-xs text-amber-800 bg-amber-50 border-b border-amber-300 flex-shrink-0">
          {lockMessage}
        </div>
      )}

      {/* 테이블 헤더 */}
      <div className={`grid ${
        selectable ? 'grid-cols-[32px_1fr_64px_92px]' : 'grid-cols-[1fr_64px_92px]'
      } px-3 py-1.5 bg-white text-xs font-medium text-slate-600 border-b border-slate-200 flex-shrink-0`}>
        {selectable && (
          <div className="flex items-center">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={(e) => handleSelectAll(e.target.checked)}
              className="w-3.5 h-3.5"
            />
          </div>
        )}
        <div>{showComment ? '프로그램 번호 / 코멘트' : '프로그램 번호'}</div>
        <div className="text-right">크기</div>
        <div className="text-right">수정일</div>
      </div>

      {/* 파일 목록 - 남은 공간 전체 사용 + 스크롤 */}
      <div
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-white"
        style={{ scrollbarGutter: 'stable' }}
      >
        {isLoading ? (
          <div className="flex items-center justify-center h-full text-gray-500 text-sm">
            로딩 중...
          </div>
        ) : sorted.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-1">
            <div className="text-gray-500 text-sm">파일 없음</div>
            {emptyMessage && (
              <div className="text-gray-600 text-xs text-center px-4">{emptyMessage}</div>
            )}
          </div>
        ) : (
          sorted.map((file) => {
            const isSelected = selectedFiles.includes(file.name);
            const isProtected = file.isProtected === true;
            return (
              <div
                key={file.name}
                className={`grid ${
                  selectable ? 'grid-cols-[32px_1fr_64px_92px]' : 'grid-cols-[1fr_64px_92px]'
                } px-3 text-sm border-b border-slate-200 transition-colors items-center select-none max-lg:[--file-row-height:22px] ${
                  isProtected ? 'cursor-not-allowed bg-slate-50' : isSelected ? 'cursor-pointer bg-blue-50' : 'cursor-pointer hover:bg-slate-50'
                }`}
                style={{ height: `var(--file-row-height, ${ROW_HEIGHT_PX}px)` }}
                onDoubleClick={() => { if (!isProtected) onDoubleClick?.(file); }}
                title={isProtected ? '파라미터 3202#4(NE9)로 보호된 9000번대 프로그램' : undefined}
              >
                {selectable && (
                  <div className="flex items-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={isProtected}
                      onChange={(e) => handleToggle(file.name, e.target.checked)}
                      className="w-3.5 h-3.5"
                    />
                  </div>
                )}
                <div className={`font-mono truncate flex items-center gap-1.5 ${isProtected ? 'text-slate-600' : 'text-[color:var(--operator-ink)]'}`} title={showComment && file.comment ? `${showActualFileName ? file.name : (file.programNo ?? file.name)} (${file.comment})` : file.name}>
                  <FileIcon />
                  <span className="truncate">
                    {showComment ? (showActualFileName ? file.name : (file.programNo ?? file.name.replace(/\.nc$/i, ''))) : file.name}
                    {showComment && file.comment ? <span className="ml-1.5 text-slate-700">({file.comment})</span> : null}
                    {isProtected && (
                      <span className="ml-1.5 inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[10px] text-amber-800">
                        <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                          <path d="M5.25 7V5a2.75 2.75 0 1 1 5.5 0v2" />
                          <rect x="3.4" y="7" width="9.2" height="6.5" rx="1.7" />
                          <path d="M8 9.6v1.3" />
                        </svg>
                        보호
                      </span>
                    )}
                  </span>
                </div>
                <div className="text-right text-slate-600 text-xs whitespace-nowrap">
                  {formatFileSize(file.size)}
                </div>
                <div className="text-right text-slate-600 text-xs whitespace-nowrap" title={file.modifiedAt ? new Date(file.modifiedAt).toLocaleString() : undefined}>
                  {formatDate(file.modifiedAt)}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 하단 상태바 */}
      <div className="px-3 py-1 text-xs text-gray-500 border-t border-slate-200 bg-white flex-shrink-0">
        {sorted.length}개 파일{selectedFiles.length > 0 && ` (${selectedFiles.length}개 선택)`}
      </div>
    </div>
  );
}

// ── 아이콘 ──
function RefreshIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
    </svg>
  );
}

function DeleteIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
