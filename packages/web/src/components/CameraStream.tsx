// CameraStream — shared HLS preview → WebRTC playback, with MJPEG fallback.
//
// [자동 복구 정책]
// - 오류 시 지수 백오프 무제한 재시도 (3s → 5s → 10s → 20s → 최대 30s)
// - 카메라 재부팅/LAN 탈착/공유기 재시작 모두 자동 복구
// - 다중 접속 가능 (서버 브로드캐스트) — BUSY 개념 없음

import { useState, useEffect, useLayoutEffect, useRef, useCallback, type SyntheticEvent } from 'react';
import type Hls from 'hls.js';
import { CameraConfig } from '../stores/cameraStore';
import { cameraServerApi } from '../lib/api';
import { connectCameraRtc } from '../lib/cameraRtc';

interface CameraStreamProps {
  camera?: CameraConfig;
  className?: string;
  showControls?: boolean;
  thumb?: boolean;
}

type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'error'
  | 'auth_error'
  | 'network_error'
  | 'timeout'
  | 'stream_ended'
  | 'disabled';

const BACKOFF_DELAYS = [3000, 5000, 10000, 20000, 30000];
const CONNECT_TIMEOUT_MS = 25000;
const sharedCamera = (_id: string) => import.meta.env?.VITE_CAMERA_SHARED !== '0';
// HLS muxers start on the first request (about 3.6 s measured), so keep a margin before MJPEG fallback.
const HLS_TIMEOUT_MS = 9000;
const HLS_LIVE_TARGET_SECONDS = 1.25;
const HLS_LIVE_MAX_SECONDS = 3;
// No new frame for this long while live means a silent stall (the default stream has a key frame every 2 s).
const STALL_TIMEOUT_MS = 8000;
const SHARED_RETURN_MS = 5 * 60 * 1000;

function getBackoffDelay(retryCount: number): number {
  return BACKOFF_DELAYS[Math.min(retryCount, BACKOFF_DELAYS.length - 1)];
}

export function CameraStream({ camera, className = '', showControls = true, thumb = false }: CameraStreamProps) {
  const [connState, setConnState] = useState<ConnectionState>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [retryCount, setRetryCount] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [rtcLive, setRtcLive] = useState(false);
  const [zoom, setZoom] = useState<number>(camera?.defaultZoom ?? 1.0);
  // Default viewing uses the light stream; high quality only for full screen or the HD button.
  const [manualHd, setManualHd] = useState(false);
  const [hdAvailable, setHdAvailable] = useState(false);
  const [liveHd, setLiveHd] = useState(false);

  useEffect(() => {
    setZoom(camera?.defaultZoom ?? 1.0);
  }, [camera?.id, camera?.defaultZoom]);

  const containerRef      = useRef<HTMLDivElement>(null);
  const imageRef          = useRef<HTMLImageElement>(null);
  const videoRef          = useRef<HTMLVideoElement>(null);
  const rtcVideoRef       = useRef<HTMLVideoElement>(null);
  const rtcRef            = useRef<ReturnType<typeof connectCameraRtc> | null>(null);
  const rtcActiveRef      = useRef(false);
  const skipRtcRef        = useRef(false);
  const hlsRef            = useRef<Hls | null>(null);
  const activeUrlRef      = useRef<string | null>(null);
  const attemptRef        = useRef(0);
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef     = useRef(0);
  const cameraIdRef       = useRef<string | undefined>(undefined);
  const mjpegViewerRef = useRef<{ cameraId: string; viewer: string } | null>(null);
  const mjpegLeaseRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const highRef = useRef(false);
  const rtcHighRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (connectTimeoutRef.current) { clearTimeout(connectTimeoutRef.current); connectTimeoutRef.current = null; }
    if (retryTimerRef.current)     { clearTimeout(retryTimerRef.current);     retryTimerRef.current = null; }
  }, []);

  const stopStream = useCallback(() => {
    clearTimers();
    if (mjpegLeaseRef.current) { clearInterval(mjpegLeaseRef.current); mjpegLeaseRef.current = null; }
    const viewer = mjpegViewerRef.current; mjpegViewerRef.current = null;
    if (viewer) void cameraServerApi.stopStream(viewer.cameraId, viewer.viewer).catch(() => undefined);
    activeUrlRef.current = null;
    rtcRef.current?.dispose(); rtcRef.current = null;
    // After a renewal the visible element shows a stream its connection does not own.
    const rtcVideo = rtcVideoRef.current;
    if (rtcVideo?.srcObject) { rtcVideo.pause(); rtcVideo.srcObject = null; }
    rtcActiveRef.current = false; setRtcLive(false); setLiveHd(false);
    imageRef.current?.removeAttribute('src');
    hlsRef.current?.destroy();
    hlsRef.current = null;
    const video = videoRef.current;
    if (video?.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  }, [clearTimers]);

  const startStream = useCallback((cameraId: string, usePilot = sharedCamera(cameraId)) => {
    if (cameraIdRef.current !== cameraId || document.hidden) return;
    stopStream();
    const attempt = `t=${Date.now()}-${++attemptRef.current}`;
    const viewer = !usePilot ? crypto.randomUUID() : undefined;
    if (viewer) {
      mjpegViewerRef.current = { cameraId, viewer };
      mjpegLeaseRef.current = setInterval(() => {
        void cameraServerApi.keepStreamAlive(cameraId, viewer).catch(() => undefined);
      }, 15000);
    }
    const url = usePilot
      ? `/api/camera/${cameraId}/hls/index.m3u8?${attempt}`
      : `${cameraServerApi.getStreamUrl(cameraId)}&${attempt}&viewer=${viewer}${thumb ? '&thumb=1' : ''}`;
    activeUrlRef.current = url;
    setConnState('connecting');
    setErrorMsg('');
    setStreamUrl(url);

    connectTimeoutRef.current = setTimeout(() => {
      if (activeUrlRef.current !== url) return;
      if (usePilot) {
        startStream(cameraId, false);
        return;
      }
      stopStream();
      setConnState('timeout');
      setStreamUrl(null);
    }, usePilot ? HLS_TIMEOUT_MS : CONNECT_TIMEOUT_MS);
  }, [stopStream, thumb]);

  const cameraId = camera?.id;
  const enabled = camera?.enabled;
  const isHls = streamUrl?.includes('/hls/index.m3u8?') ?? false;
  useEffect(() => {
    const video = videoRef.current;
    if (!isHls || !streamUrl || !video || !cameraId) return;
    const request = new AbortController();
    const fallback = () => {
      if (rtcActiveRef.current) return;
      const id = cameraIdRef.current;
      if (id && activeUrlRef.current === streamUrl) startStream(id, false);
    };
    void cameraServerApi.openHlsSession(cameraId, request.signal).then(async (session) => {
      if (!session.success) throw new Error('Camera session unavailable');
      if (activeUrlRef.current !== streamUrl) return;
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = streamUrl;
      } else {
        const { default: Player } = await import('hls.js');
        if (activeUrlRef.current !== streamUrl) return;
        if (!Player.isSupported()) {
          fallback();
          return;
        }
        const player = new Player({
          lowLatencyMode: true,
          liveSyncDuration: HLS_LIVE_TARGET_SECONDS,
          liveMaxLatencyDuration: HLS_LIVE_MAX_SECONDS,
          maxLiveSyncPlaybackRate: 1.1,
          maxBufferLength: 6,
        });
        hlsRef.current = player;
        player.on(Player.Events.ERROR, (_, data) => {
          if (data.fatal) fallback();
        });
        player.attachMedia(video);
        player.loadSource(streamUrl);
      }
    }).catch(() => {
      if (!request.signal.aborted) fallback();
    });
    return () => request.abort();
  }, [cameraId, isHls, streamUrl, startStream]);

  // HLS starts immediately. Upgrade only once a WebRTC frame is actually playable.
  useEffect(() => {
    if (!isHls || !streamUrl || !cameraId || !rtcVideoRef.current) return;
    const request = new AbortController();
    const skipped = skipRtcRef.current; skipRtcRef.current = false;
    let rtc: ReturnType<typeof connectCameraRtc> | null = null;
    let renewal: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof connectCameraRtc> | null = null;
    void cameraServerApi.playback(cameraId, request.signal).then(response => {
      if (request.signal.aborted || activeUrlRef.current !== streamUrl || !response.success || !response.data) return;
      if (response.data.mode === 'legacy') { startStream(cameraId, false); return; }
      setHdAvailable(!!response.data.highQuality);
      if (response.data.mode !== 'webrtc' || skipped || typeof RTCPeerConnection === 'undefined' || !rtcVideoRef.current) return;
      const playback = response.data;
      const high = highRef.current && !!playback.highQuality;
      const current = () => !request.signal.aborted && activeUrlRef.current === streamUrl;
      const methods = { offer: (id: string, sdp: string, signal: AbortSignal) => cameraServerApi.rtcOffer(id, sdp, signal, high), remove: cameraServerApi.rtcRemove, keepAlive: cameraServerApi.rtcKeepAlive };
      const failed = () => {
        if (!current()) return;
        const wasLive = rtcActiveRef.current;
        clearTimeout(renewal); rtc?.dispose(); if (rtcRef.current === rtc) rtcRef.current = null;
        if (wasLive) { skipRtcRef.current = true; startStream(cameraId, true); }
      };
      // A failed high quality start leaves the default HLS picture playing.
      rtc = connectCameraRtc(cameraId, playback, rtcVideoRef.current, methods, failed, high ? 30000 : 12000);
      rtcRef.current = rtc; rtcHighRef.current = high;
      // Renew before the one-hour TURN credential expires (all-day monitoring), only while WebRTC is what plays.
      // The next connection plays in a detached element first; the visible picture switches on its first frame.
      const renew = () => {
        if (!current() || !rtcActiveRef.current || !rtcVideoRef.current) return;
        const spare = document.createElement('video'); spare.muted = true; spare.playsInline = true;
        let next: ReturnType<typeof connectCameraRtc> | null = null, swapped = false, abandoned = false;
        const retryLater = () => {
          if (swapped || abandoned) return;
          abandoned = true; next?.dispose(); if (pending === next) pending = null;
          if (current()) renewal = setTimeout(renew, 60 * 1000);
        };
        spare.addEventListener('playing', () => {
          const visible = rtcVideoRef.current;
          if (abandoned || !next) return;
          if (!current() || !visible) { retryLater(); return; }
          swapped = true; pending = null;
          const previous = rtc; rtc = next; rtcRef.current = next;
          visible.srcObject = spare.srcObject; void visible.play().catch(() => undefined);
          previous?.dispose();
          renewal = setTimeout(renew, 45 * 60 * 1000);
        }, { once: true });
        next = connectCameraRtc(cameraId, playback, spare, methods, () => { if (swapped) failed(); else retryLater(); }, high ? 30000 : 12000);
        pending = next;
      };
      renewal = setTimeout(renew, 45 * 60 * 1000);
    }).catch(() => { /* Existing HLS remains available if negotiation is unavailable. */ });
    return () => { request.abort(); clearTimeout(renewal); pending?.dispose(); rtc?.dispose(); if (rtcRef.current === rtc) rtcRef.current = null; };
  }, [cameraId, isHls, streamUrl, startStream]);

  useLayoutEffect(() => {
    retryCountRef.current = 0;
    setRetryCount(0);
    cameraIdRef.current = enabled ? cameraId : undefined;
    setManualHd(false); setHdAvailable(false); highRef.current = false;

    if (!cameraId || !enabled || document.hidden) {
      setConnState(cameraId && !enabled ? 'disabled' : 'idle');
      setStreamUrl(null);
    } else {
      startStream(cameraId);
    }

    return () => {
      cameraIdRef.current = undefined;
      stopStream();
    };
  }, [cameraId, enabled, startStream, stopStream]);

  const scheduleRetry = useCallback((state: ConnectionState, msg: string) => {
    const id = cameraIdRef.current;
    if (!id || document.hidden) return;
    stopStream();
    const delay = getBackoffDelay(retryCountRef.current);
    retryCountRef.current += 1;
    setRetryCount(retryCountRef.current);
    setConnState(state);
    setErrorMsg(msg);
    setStreamUrl(null);
    retryTimerRef.current = setTimeout(() => {
      startStream(id);
    }, delay);
  }, [startStream, stopStream]);

  const markLive = useCallback(() => {
    clearTimers();
    retryCountRef.current = 0;
    setRetryCount(0);
    setConnState('live');
    setErrorMsg('');
  }, [clearTimers]);

  const handleLoad = useCallback((event: SyntheticEvent<HTMLImageElement>) => {
    if (!activeUrlRef.current || event.currentTarget.getAttribute('src') !== activeUrlRef.current) return;
    markLive();
  }, [markLive]);

  const handleError = useCallback((event: SyntheticEvent<HTMLImageElement>) => {
    if (!activeUrlRef.current || event.currentTarget.getAttribute('src') !== activeUrlRef.current) return;
    scheduleRetry('error', '연결 오류 — 자동 재시도 중');
  }, [scheduleRetry]);

  useEffect(() => {
    if (connState === 'timeout' && !activeUrlRef.current) {
      scheduleRetry('timeout', '카메라 응답 없음 — 자동 재시도 중');
    }
  }, [connState, scheduleRetry]);

  const handleRetry = useCallback(() => {
    if (!cameraIdRef.current) return;
    retryCountRef.current = 0;
    setRetryCount(0);
    startStream(cameraIdRef.current);
  }, [startStream]);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // Switching quality reconnects: HLS shows the default picture at once, then WebRTC upgrades.
  const highQuality = hdAvailable && !thumb && (manualHd || isFullscreen);
  useEffect(() => {
    if (highRef.current === highQuality) return;
    highRef.current = highQuality;
    if (cameraIdRef.current) startStream(cameraIdRef.current);
  }, [highQuality, startStream]);

  useEffect(() => {
    const handleVisibility = () => {
      if (!cameraIdRef.current) return;
      if (document.hidden) {
        stopStream();
        setStreamUrl(null);
        setConnState('idle');
      } else {
        retryCountRef.current = 0;
        setRetryCount(0);
        startStream(cameraIdRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [stopStream, startStream]);

  // A picture that stops without any error (no new frames) reconnects on its own instead of waiting for the refresh button.
  useEffect(() => {
    if (connState !== 'live' || !isHls || !cameraId) return;
    let last = -1, since = Date.now();
    const timer = setInterval(() => {
      if (document.hidden) { since = Date.now(); return; }
      const video = rtcLive ? rtcVideoRef.current : videoRef.current;
      if (!video) return;
      const frames = video.getVideoPlaybackQuality?.().totalVideoFrames;
      const progress = frames || video.currentTime;
      if (progress !== last) { last = progress; since = Date.now(); return; }
      if (Date.now() - since >= STALL_TIMEOUT_MS && cameraIdRef.current) startStream(cameraIdRef.current);
    }, 2000);
    return () => clearInterval(timer);
  }, [connState, isHls, rtcLive, streamUrl, cameraId, startStream]);

  // The MJPEG fallback is a stopgap: after a while, try the shared stream again.
  useEffect(() => {
    if (connState !== 'live' || isHls || !streamUrl || !cameraId || !sharedCamera(cameraId)) return;
    const timer = setTimeout(() => { if (cameraIdRef.current) startStream(cameraIdRef.current); }, SHARED_RETURN_MS);
    return () => clearTimeout(timer);
  }, [connState, isHls, streamUrl, cameraId, startStream]);

  if (!camera) {
    return (
      <div className={`flex items-center justify-center bg-gray-900 text-gray-500 ${className}`}>
        <div className="text-center">
          <CameraIcon className="w-12 h-12 mx-auto mb-2 opacity-30" />
          <p className="text-sm">이 장비에 연결된 카메라가 없습니다</p>
          <p className="text-xs mt-1 text-gray-600">설정에서 카메라를 등록하세요</p>
        </div>
      </div>
    );
  }

  const isRetrying = connState !== 'live' && connState !== 'idle' && connState !== 'disabled' && retryCount > 0;
  const nextRetryDelay = Math.round(getBackoffDelay(retryCountRef.current) / 1000);

  return (
    <div
      ref={containerRef}
      data-camera-protocol={rtcLive ? 'webrtc' : isHls ? 'hls' : 'mjpeg'}
      className={`relative bg-black overflow-hidden ${className} ${isFullscreen ? 'w-screen h-screen' : ''}`}
    >
      {streamUrl && (isHls ? (<>
        <video
          key={streamUrl}
          ref={videoRef}
          autoPlay
          muted
          playsInline
          onPlaying={() => {
            if (activeUrlRef.current === streamUrl) markLive();
          }}
          onTimeUpdate={(event) => {
            const video = event.currentTarget;
            if (activeUrlRef.current !== streamUrl || hlsRef.current || video.paused || video.seeking) return;
            const { seekable } = video;
            if (!seekable.length) return;
            const lastRange = seekable.length - 1;
            const liveEdge = seekable.end(lastRange);
            if (liveEdge - video.currentTime > HLS_LIVE_MAX_SECONDS) {
              video.currentTime = Math.max(seekable.start(lastRange), liveEdge - HLS_LIVE_TARGET_SECONDS);
            }
          }}
          onError={() => {
            if (!rtcActiveRef.current && activeUrlRef.current === streamUrl && cameraIdRef.current) startStream(cameraIdRef.current, false);
          }}
          className={`absolute inset-0 w-full h-full object-contain transition-transform duration-150 ${rtcLive ? 'invisible' : ''}`}
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
          aria-label={camera.name}
        />
        <video ref={rtcVideoRef} autoPlay muted playsInline
          onPlaying={() => {
            if (!rtcRef.current || activeUrlRef.current !== streamUrl) return;
            rtcActiveRef.current = true; setRtcLive(true); setLiveHd(rtcHighRef.current); markLive();
            hlsRef.current?.destroy(); hlsRef.current = null;
            videoRef.current?.pause(); videoRef.current?.removeAttribute('src');
          }}
          className={`absolute inset-0 w-full h-full object-contain transition-transform duration-150 ${rtcLive ? '' : 'invisible'}`}
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }} aria-label={`${camera.name} 실시간`} />
      </>) : (
        <img
          key={streamUrl}
          ref={imageRef}
          src={streamUrl}
          onLoad={handleLoad}
          onError={handleError}
          className="absolute inset-0 w-full h-full object-contain transition-transform duration-150"
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
          alt={camera.name}
        />
      ))}

      {/* 연결 중 오버레이 */}
      {connState === 'connecting' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80">
          <div className="text-center text-gray-400">
            <div className="w-8 h-8 border-2 border-gray-500 border-t-blue-400 rounded-full animate-spin mx-auto mb-2" />
            <p className="text-sm">{isRetrying ? `재연결 중... (${retryCount}회차)` : '연결 중...'}</p>
            <p className="text-xs mt-1 text-gray-600">{camera.ipAddress}</p>
          </div>
        </div>
      )}

      {/* 오류 오버레이 */}
      {(connState === 'error' || connState === 'network_error' || connState === 'timeout' || connState === 'stream_ended') && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90">
          <div className="text-center px-4">
            <svg className="w-10 h-10 mx-auto mb-2 text-yellow-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M12 9v2m0 4h.01M5.07 19H19a2 2 0 001.75-2.75L13.75 4a2 2 0 00-3.5 0L3.25 16.25A2 2 0 005.07 19z" />
            </svg>
            <p className="text-sm font-medium text-yellow-400">
              {connState === 'timeout'       ? '타임아웃'      :
               connState === 'stream_ended'  ? '스트림 종료'   :
               connState === 'network_error' ? '네트워크 오류' : '연결 오류'}
            </p>
            {errorMsg && <p className="text-xs mt-1 text-gray-400">{errorMsg}</p>}
            <p className="text-xs mt-1 text-gray-600">{camera.ipAddress}:{camera.rtspPort}</p>
            <p className="text-xs mt-2 text-gray-500">
              {nextRetryDelay}초 후 자동 재시도 ({retryCount}회 시도됨)
            </p>
            <button
              onClick={handleRetry}
              className="mt-3 px-3 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition-colors"
            >
              지금 재연결
            </button>
          </div>
        </div>
      )}

      {/* 인증 오류 */}
      {connState === 'auth_error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90">
          <div className="text-center px-4">
            <svg className="w-10 h-10 mx-auto mb-2 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <p className="text-sm font-medium text-red-400">인증 실패</p>
            <p className="text-xs mt-1 text-gray-400">카메라 ID/PW를 확인하세요</p>
            <button onClick={handleRetry} className="mt-3 px-3 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition-colors">
              재시도
            </button>
          </div>
        </div>
      )}

      {connState === 'disabled' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80">
          <p className="text-sm text-gray-500">카메라 비활성화 상태</p>
        </div>
      )}

      {/* LIVE 배지 */}
      {connState === 'live' && (
        <div className="absolute top-2 left-2 flex items-center gap-2 pointer-events-none">
          <span className="flex items-center gap-1 px-2 py-0.5 bg-red-600 text-white text-xs font-bold rounded">
            <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" />
            LIVE
          </span>
          <span className="text-white text-xs bg-black/50 px-2 py-0.5 rounded">{camera.name}</span>
          {liveHd && <span className="text-white text-xs font-bold bg-blue-600/80 px-1.5 py-0.5 rounded">HD</span>}
        </div>
      )}

      {/* 컨트롤 버튼 */}
      {showControls && connState === 'live' && (
        <div className="absolute top-2 right-2 flex gap-1">
          <button
            onClick={() => setZoom((z) => Math.max(1.0, parseFloat((z - 0.1).toFixed(1))))}
            className="p-1.5 bg-black/50 text-white rounded hover:bg-black/70 transition-colors text-sm font-bold leading-none"
            title="축소"
          >−</button>
          <button
            onClick={() => setZoom(camera.defaultZoom ?? 1.0)}
            className="px-2 py-1 bg-black/50 text-white rounded hover:bg-black/70 transition-colors text-xs font-mono min-w-[38px] text-center"
            title="기본 배율로 초기화"
          >{zoom.toFixed(1)}x</button>
          <button
            onClick={() => setZoom((z) => Math.min(4.0, parseFloat((z + 0.1).toFixed(1))))}
            className="p-1.5 bg-black/50 text-white rounded hover:bg-black/70 transition-colors text-sm font-bold leading-none"
            title="확대"
          >+</button>
          {hdAvailable && !isFullscreen && (
            <button
              onClick={() => setManualHd(value => !value)}
              className={`px-2 py-1 rounded text-xs font-bold leading-none transition-colors ${manualHd ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-black/50 text-white/80 hover:bg-black/70'}`}
              title={manualHd ? '기본 화질로 보기' : '고화질로 보기'}
              aria-pressed={manualHd}
            >HD</button>
          )}
          <button onClick={handleRetry} className="p-1.5 bg-black/50 text-white rounded hover:bg-black/70 transition-colors" title="새로고침">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
          <button onClick={toggleFullscreen} className="p-1.5 bg-black/50 text-white rounded hover:bg-black/70 transition-colors" title={isFullscreen ? '전체화면 종료' : '전체화면'}>
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              {isFullscreen ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5M15 15l5.25 5.25" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
              )}
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

function CameraIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
        d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
  );
}
