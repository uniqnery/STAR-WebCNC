// useMobilePaneSwipe - 모바일 세로 화면에서 두 칸(예: 모니터/패널)을 손가락을 따라 밀어 넘긴다.
//
// 페이지 쪽 준비:
// - 페이지 루트에 rootRef 와 class "mobile-pane-root" (index.css operator-main-fill 과 함께 화면 끝까지 채움)
// - 두 칸을 감싼 요소에 trackRef 와 세로 화면용 "max-lg:portrait:flex max-lg:portrait:gap-3"
// - 각 칸에 "max-lg:portrait:flex max-lg:portrait:shrink-0 max-lg:portrait:w-full"
//
// 거르는 경우: 두 손가락(확대·축소), 확대된 화면, 세로 스크롤, 입력칸·가로 스크롤 영역에서 시작한 밀기.
// 가로 넘김이 잡히면 window 에 PANE_SWIPE_EVENT 를 보낸다(원격 조작반 키가 받아 누름을 취소).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const PANE_SWIPE_EVENT = 'mobile-pane-swipe';

const PANE_GAP = '0.75rem'; // max-lg:portrait:gap-3 과 같은 값
const PANE_SLIDE_MS = 280;
const PORTRAIT_MOBILE_QUERY = '(max-width: 1023.98px) and (orientation: portrait)';

export function usePortraitMobile(): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia(PORTRAIT_MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PORTRAIT_MOBILE_QUERY);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return matches;
}

/** 손가락이 닿은 곳에 가로로 스크롤되는 영역이 있으면 그 영역의 스크롤을 우선한다. */
function hasHorizontalScroller(target: Element | null, root: Element): boolean {
  for (let el = target; el && el !== root; el = el.parentElement) {
    const { overflowX } = getComputedStyle(el);
    if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

/**
 * @param tabs   두 칸의 이름 (왼쪽, 오른쪽)
 * @param active 지금 보이는 칸
 * @param setActive 칸 바꾸기
 * @param layoutKey 두 칸이 다시 그려지는 값(예: 선택 장비). 바뀌면 위치를 다시 맞춘다.
 */
export function useMobilePaneSwipe<T extends string>(
  tabs: readonly [T, T],
  active: T,
  setActive: (tab: T) => void,
  layoutKey?: unknown,
) {
  const isPortraitMobile = usePortraitMobile();
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef(0);
  indexRef.current = active === tabs[1] ? 1 : 0;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const setActiveRef = useRef(setActive);
  setActiveRef.current = setActive;

  // 드래그 중에는 React 렌더 없이 두 칸의 transform만 직접 바꾼다.
  const setPaneOffset = useCallback((dragPx: number, animate: boolean) => {
    const track = trackRef.current;
    if (!track) return;
    const idx = indexRef.current;
    for (const el of Array.from(track.children) as HTMLElement[]) {
      el.style.transition = animate ? `transform ${PANE_SLIDE_MS}ms cubic-bezier(0.22, 0.8, 0.24, 1)` : 'none';
      el.style.transform = `translate3d(calc(${-idx} * (100% + ${PANE_GAP}) + ${dragPx}px), 0, 0)`;
    }
  }, []);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const panes = Array.from(track.children) as HTMLElement[];
    if (!isPortraitMobile) {
      panes.forEach((el) => {
        el.style.transition = '';
        el.style.transform = '';
        el.inert = false;
        el.removeAttribute('aria-hidden');
      });
      return;
    }
    setPaneOffset(0, true);
    const idx = indexRef.current;
    panes.forEach((el, i) => {
      el.inert = i !== idx;
      if (i !== idx) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    });
  }, [active, isPortraitMobile, layoutKey, setPaneOffset]);

  // 본문 영역(main)을 세로 배치로 바꿔 아래 기록 박스가 화면 끝까지 채우게 한다(index.css operator-main-fill).
  // iOS Safari가 페이지 전환 직후 :has() 를 놓치는 경우가 있어 표시를 직접 붙인다.
  useLayoutEffect(() => {
    const main = rootRef.current?.closest('.operator-main');
    if (!main) return;
    main.classList.add('operator-main-fill');
    return () => main.classList.remove('operator-main-fill');
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !isPortraitMobile) return;
    let g: { x0: number; y0: number; t0: number; dx: number; axis: 'x' | 'y' | null; blocked: boolean } | null = null;

    const cancelDrag = () => { if (g?.axis === 'x') setPaneOffset(0, true); };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        // 두 손가락(확대·축소)이 시작되면 이번 동작 전체를 넘김에서 뺀다.
        cancelDrag();
        if (g) g.blocked = true;
        else g = { x0: 0, y0: 0, t0: 0, dx: 0, axis: null, blocked: true };
        return;
      }
      const target = e.target as Element | null;
      const zoomed = (window.visualViewport?.scale ?? 1) > 1.01;
      const blocked = zoomed
        || !!target?.closest?.('input, textarea, select, [data-page-overlay]')
        || hasHorizontalScroller(target, root);
      const t = e.touches[0];
      g = { x0: t.clientX, y0: t.clientY, t0: performance.now(), dx: 0, axis: null, blocked };
    };
    const onMove = (e: TouchEvent) => {
      if (!g || g.blocked) return;
      if (e.touches.length > 1) { cancelDrag(); g.blocked = true; return; }
      const t = e.touches[0];
      const dx = t.clientX - g.x0;
      const dy = t.clientY - g.y0;
      if (!g.axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        g.axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
        // 키·버튼 위에서 시작했어도 가로 넘김이 잡히면 그 누름은 취소한다.
        if (g.axis === 'x') window.dispatchEvent(new Event(PANE_SWIPE_EVENT));
      }
      if (g.axis !== 'x') return;
      if (e.cancelable) e.preventDefault();
      const idx = indexRef.current;
      const atEdge = (idx === 0 && dx > 0) || (idx === 1 && dx < 0);
      g.dx = dx;
      setPaneOffset(atEdge ? dx / 3 : dx, false);
    };
    const onEnd = (e: TouchEvent) => {
      if (!g || e.touches.length > 0) return;
      const done = g;
      g = null;
      if (done.blocked || done.axis !== 'x') return;
      const width = trackRef.current?.clientWidth ?? window.innerWidth;
      const speed = Math.abs(done.dx) / Math.max(1, performance.now() - done.t0);
      const far = Math.abs(done.dx) > width * 0.25 || (Math.abs(done.dx) > 30 && speed > 0.35);
      const idx = indexRef.current;
      if (far && done.dx < 0 && idx === 0) setActiveRef.current(tabsRef.current[1]);
      else if (far && done.dx > 0 && idx === 1) setActiveRef.current(tabsRef.current[0]);
      else setPaneOffset(0, true);
    };
    const onCancel = () => { cancelDrag(); g = null; };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: false });
    root.addEventListener('touchend', onEnd, { passive: true });
    root.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onCancel);
    };
  }, [isPortraitMobile, setPaneOffset]);

  return { rootRef, trackRef, isPortraitMobile };
}
