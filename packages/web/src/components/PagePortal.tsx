// PagePortal - 화면 전체를 덮는 팝업을 페이지 바탕 위층에 띄운다.
// 모바일 세로 화면에서는 칸 넘김(hooks/useMobilePaneSwipe)이 각 칸에 transform을 걸어,
// 그 안의 position:fixed 팝업이 화면이 아니라 칸 기준으로 갇히고 잘린다.
// 그래서 팝업을 넘김 칸 밖(가장 가까운 .mobile-pane-root, 없으면 .operator-main, 그다음 body)으로 옮긴다.
// 페이지 바탕 안에 두므로 테마·화면별 CSS 범위(.operator-main, .operator-light 등)는 그대로 적용된다.
// 떠 있는 동안에는 뒤 본문(.operator-main) 스크롤을 잠그고, data-page-overlay 표시로 칸 넘김에서 뺀다.
// iOS는 스크롤할 내용이 없는 곳(짧은 목록, 머리, 배경)을 문지르면 화면 전체를 움직이므로,
// 손가락 아래에 실제로 스크롤되는 영역이 없으면 터치 이동을 막는다.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// 여러 팝업이 겹쳐도 마지막 팝업이 닫힐 때 한 번만 잠금을 푼다.
let lockCount = 0;
let savedOverflow = '';

function lockMainScroll(main: HTMLElement | null): () => void {
  if (!main) return () => {};
  if (lockCount === 0) {
    savedOverflow = main.style.overflow;
    main.style.overflow = 'hidden';
  }
  lockCount += 1;
  return () => {
    lockCount -= 1;
    if (lockCount === 0) main.style.overflow = savedOverflow;
  };
}

function canScrollFrom(target: EventTarget | null, overlay: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== overlay; el = el.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) return true;
    if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

export function PagePortal({ children }: { children: ReactNode }) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    setTarget(
      anchor.closest<HTMLElement>('.mobile-pane-root')
        ?? anchor.closest<HTMLElement>('.operator-main')
        ?? document.body,
    );
    return lockMainScroll(anchor.closest<HTMLElement>('.operator-main'));
  }, []);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const onMove = (e: TouchEvent) => {
      if (e.touches.length > 1) return;
      if (e.cancelable && !canScrollFrom(e.target, overlay)) e.preventDefault();
    };
    overlay.addEventListener('touchmove', onMove, { passive: false });
    return () => overlay.removeEventListener('touchmove', onMove);
  }, [target]);

  return (
    <>
      <span ref={anchorRef} hidden />
      {target && createPortal(<div ref={overlayRef} data-page-overlay="">{children}</div>, target)}
    </>
  );
}
