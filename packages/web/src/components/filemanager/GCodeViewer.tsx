// GCodeViewer - G-Code 열람/편집 모달 (구문 강조)

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useFileStore } from '../../stores/fileStore';
import { GCodeLine } from './GCodeLine';
import { useAuthStore } from '../../stores/authStore';
import { CopyGuard } from '../CopyGuard';

export function GCodeViewer() {
  const viewer = useFileStore((s) => s.viewer);
  const closeViewer = useFileStore((s) => s.closeViewer);
  const updateViewerContent = useFileStore((s) => s.updateViewerContent);
  const saveViewerContent = useFileStore((s) => s.saveViewerContent);
  const user = useAuthStore((s) => s.user);
  const canEdit = user?.role === 'ADMIN' || user?.role === 'HQ_ENGINEER';

  const [isEditing, setIsEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // 편집 모드 시 textarea에 포커스
  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [isEditing]);

  // 모달 닫힐 때 편집 모드 해제
  useEffect(() => {
    if (!viewer.isOpen) {
      setIsEditing(false);
    }
  }, [viewer.isOpen]);

  const handleSave = useCallback(() => {
    saveViewerContent();
    setIsEditing(false);
  }, [saveViewerContent]);

  const handleClose = useCallback(() => {
    if (viewer.dirty) {
      if (!confirm('저장하지 않은 변경사항이 있습니다. 닫으시겠습니까?')) return;
    }
    setIsEditing(false);
    closeViewer();
  }, [viewer.dirty, closeViewer]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Ctrl+S: 저장
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      if (isEditing && viewer.dirty) handleSave();
    }
    // Escape: 닫기
    if (e.key === 'Escape') {
      handleClose();
    }
  }, [isEditing, viewer.dirty, handleSave, handleClose]);

  const lines = useMemo(() => viewer.content.split('\n'), [viewer.content]);
  const lineCount = lines.length;

  if (!viewer.isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onKeyDown={handleKeyDown}
    >
      <div className="bg-[var(--operator-canvas)] rounded-lg shadow-2xl w-[800px] max-w-[90vw] h-[600px] max-h-[85vh] flex flex-col border border-slate-200">
        {/* 헤더 */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <span className="text-sm font-mono font-bold text-slate-900">{viewer.fileName}</span>
            {viewer.dirty && (
              <span className="text-xs text-yellow-400 font-medium">* 수정됨</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!viewer.readOnly && canEdit && !isEditing && (
              <button
                onClick={() => setIsEditing(true)}
                className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
              >
                편집
              </button>
            )}
            {isEditing && viewer.dirty && (
              <button
                onClick={handleSave}
                className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700 transition-colors"
              >
                저장
              </button>
            )}
            {isEditing && (
              <button
                onClick={() => setIsEditing(false)}
                className="px-3 py-1 text-xs bg-slate-200 text-slate-900 rounded hover:bg-gray-500 transition-colors"
              >
                취소
              </button>
            )}
            <button
              onClick={handleClose}
              className="p-1 text-slate-600 hover:text-slate-900 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* 본문 */}
        <div className="flex-1 min-h-0 overflow-auto program-surface font-mono text-sm text-slate-700">
          {isEditing ? (
            <div className="flex h-full">
              {/* 줄 번호 (편집 모드) */}
              <EditLineNumbers lineCount={viewer.content.split('\n').length} />
              <textarea
                ref={textareaRef}
                value={viewer.content}
                onChange={(e) => updateViewerContent(e.target.value)}
                className="flex-1 program-surface text-slate-700 p-2 resize-none outline-none font-mono text-sm leading-6 border-none"
                spellCheck={false}
              />
            </div>
          ) : (
            <CopyGuard className="min-h-full">
              <HighlightedCode lines={lines} />
            </CopyGuard>
          )}
        </div>

        {/* 하단 상태바 */}
        <div className="flex items-center justify-between px-4 py-1.5 border-t border-slate-200 text-xs text-gray-500">
          <span>{lineCount} lines</span>
          <div className="flex items-center gap-3">
            {isEditing && <span className="text-blue-400">편집 중</span>}
            {viewer.readOnly && <span className="text-yellow-500">읽기 전용</span>}
            <span>UTF-8</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── 편집 모드 줄 번호 ──
function EditLineNumbers({ lineCount }: { lineCount: number }) {
  const nums = Array.from({ length: lineCount }, (_, i) => i + 1);
  return (
    <div className="program-surface text-slate-600 text-right px-2 py-2 select-none leading-6 border-r border-slate-200 min-w-[40px]">
      {nums.map((n) => (
        <div key={n}>{n}</div>
      ))}
    </div>
  );
}

// ── 구문 강조 코드 뷰 ──
function HighlightedCode({ lines }: { lines: string[] }) {
  return (
    <div className="p-0">
      {lines.map((line, i) => (
        <div key={i} className="flex leading-6 hover:bg-slate-100/50">
          {/* 줄 번호 */}
          <span className="w-10 text-right px-2 text-gray-600 select-none flex-shrink-0 bg-white/30">
            {i + 1}
          </span>
          {/* 코드 */}
          <span className="px-2 whitespace-pre">
            <GCodeLine text={line} />
          </span>
        </div>
      ))}
    </div>
  );
}
