// 프로그램 읽기 화면용 복사 방지 영역
// 글자 선택·드래그·복사·잘라내기·오른쪽 클릭·길게 눌러 복사·인쇄를 막는다(CSS .copy-guard).
// 화면 캡처나 개발자 도구까지 막지는 못한다 — 일반 사용자가 쉽게 복사해 가는 길을 막는 보완이다.

import { useEffect, useRef, type HTMLAttributes, type SyntheticEvent } from 'react';

const block = (event: Event | SyntheticEvent) => { event.preventDefault(); event.stopPropagation(); };

/** 선택 영역이 이 요소의 내용을 조금이라도 포함하는가 */
function selectionTouches(element: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i++) {
    if (selection.getRangeAt(i).intersectsNode(element)) return true;
  }
  return false;
}

export function CopyGuard({ className = '', children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // 화면 전체 선택(Ctrl+A) 뒤 복사처럼 이 영역 밖에서 시작한 복사도 막는다.
    const onDocumentCopy = (event: ClipboardEvent) => {
      if (!selectionTouches(element)) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', '');
    };
    element.addEventListener('selectstart', block);
    document.addEventListener('copy', onDocumentCopy, true);
    document.addEventListener('cut', onDocumentCopy, true);
    return () => {
      element.removeEventListener('selectstart', block);
      document.removeEventListener('copy', onDocumentCopy, true);
      document.removeEventListener('cut', onDocumentCopy, true);
    };
  }, []);

  return (
    <div
      ref={ref}
      {...rest}
      className={`copy-guard ${className}`}
      onCopy={block}
      onCut={block}
      onContextMenu={block}
      onDragStart={block}
    >
      {children}
    </div>
  );
}
