import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';

const VIEWPORT_ALLOW_ZOOM = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
const VIEWPORT_RESET_ZOOM = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover';

function installOrientationZoomReset() {
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
  if (!viewport || !isTouchDevice) return;

  let resetTimer: number | undefined;

  const resetViewportZoom = () => {
    window.clearTimeout(resetTimer);
    viewport.setAttribute('content', VIEWPORT_RESET_ZOOM);
    window.scrollTo(0, 0);
    resetTimer = window.setTimeout(() => {
      viewport.setAttribute('content', VIEWPORT_ALLOW_ZOOM);
    }, 350);
  };

  window.addEventListener('orientationchange', resetViewportZoom, { passive: true });
  window.screen.orientation?.addEventListener?.('change', resetViewportZoom);
}

installOrientationZoomReset();

/**
 * 앱 전체 높이 보정: #root 높이(--app-height)를 실제 화면 높이로 맞춘다.
 * - iOS 홈 화면 앱(상태바 투명, viewport-fit=cover)은 처음 켤 때 화면 높이를 상태바만큼 작게 알려주고
 *   화면을 끌어 출렁이게 한 뒤에야 바로잡는 경우가 있다. 주소창이 없으니 기기 화면 크기(screen)를 그대로 쓴다.
 *   (iPad 분할 화면처럼 앱 창이 화면 폭보다 좁으면 이 방식을 쓰지 않는다.)
 * - 그 밖(사파리·PC)은 보이는 화면 높이(innerHeight)를 쓴다.
 * 두 손가락 확대 중에는 값이 확대 화면 기준으로 바뀌므로 갱신하지 않는다.
 */
function readIosStandaloneHeight(): number | null {
  if ((navigator as Navigator & { standalone?: boolean }).standalone !== true) return null;
  const long = Math.max(window.screen.width, window.screen.height);
  const short = Math.min(window.screen.width, window.screen.height);
  const portrait = window.matchMedia('(orientation: portrait)').matches;
  const fullWidth = portrait ? short : long;
  if (Math.abs(window.innerWidth - fullWidth) > 1) return null;
  return portrait ? long : short;
}

function installAppHeightSync() {
  const apply = () => {
    if ((window.visualViewport?.scale ?? 1) > 1.01) return;
    const h = readIosStandaloneHeight() ?? window.innerHeight;
    if (h > 0) document.documentElement.style.setProperty('--app-height', `${h}px`);
  };
  apply();
  window.addEventListener('resize', apply, { passive: true });
  window.addEventListener('orientationchange', () => window.setTimeout(apply, 350), { passive: true });
  window.addEventListener('pageshow', apply, { passive: true });
  window.visualViewport?.addEventListener('resize', apply, { passive: true });
  // 아이폰이 첫 화면 높이를 늦게 바로잡는 경우를 대비해 처음 1초 동안 몇 번 더 확인한다.
  for (const ms of [100, 300, 600, 1000]) window.setTimeout(apply, ms);
}

installAppHeightSync();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
