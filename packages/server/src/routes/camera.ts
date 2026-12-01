// Camera Routes — shared MediaMTX playback and MJPEG fallback
//
// [설계 정책]
// - 카메라 ID와 화질 조합당 FFmpeg 프로세스 1개
// - 구독자(시청자) 무제한 — Set<Response> 브로드캐스트
// - 마지막 구독자 퇴장 시 FFmpeg 자동 종료
// - 해상도/FPS: CameraConfig.width / fps 설정값 사용 (기본 1280px / 20fps)

import { Router, Request, Response, NextFunction } from 'express';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { prisma } from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import cameraMedia, { mediaRtsp } from './cameraMedia';
import { cameraSource, cameraSourceKey, cameraSources } from '../lib/cameraSources';
import { ensureCameraRelay, reconcileCameraRelays } from '../lib/cameraRelay';
import { isIP } from 'node:net';
import { cameraPathCandidates, discoverCamera } from '../lib/cameraDiscovery';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ffmpegPath: string | null = require('ffmpeg-static');

const router = Router();

export interface CameraConfig {
  id: string;
  name: string;
  ipAddress: string;
  rtspPort: number;
  streamPath: string;
  username: string;
  password: string;
  enabled: boolean;
  assignedMachineId?: string;
  defaultZoom?: number;
  width?: number;  // FFmpeg 출력 가로 해상도 (기본 1280)
  fps?: number;    // FFmpeg 출력 FPS (기본 20)
}

export type CameraErrorCode =
  | 'AUTH_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'STREAM_ENDED'
  | 'NOT_FOUND'
  | 'FFMPEG_ERROR'
  | 'INTERNAL_ERROR';

// ── Active stream 관리
interface ActiveStream {
  process: ChildProcessWithoutNullStreams;
  subscribers: Set<Response>;
  startedAt: number;
  graceTimer?: ReturnType<typeof setTimeout>; // 마지막 구독자 퇴장 후 유예 타이머
  watchdogTimer?: ReturnType<typeof setTimeout>;
}
const activeStreams = new Map<string, ActiveStream>();
const viewers = new Map<string, { owner: string; cameraId: string; response: Response; key: string; stream: ActiveStream; seenAt: number }>();
const viewerKeys = new WeakMap<Response, string>();
const viewerId = /^[a-f0-9-]{36}$/i;
const viewerCleanup = setInterval(() => {
  for (const [id, viewer] of viewers) if (Date.now() - viewer.seenAt > 45000) {
    viewers.delete(id); removeSubscriber(viewer.key, viewer.stream, viewer.response); viewer.response.destroy();
  }
}, 15000);
viewerCleanup.unref();

// 마지막 구독자 퇴장 후 FFmpeg 유지 시간 (재진입 시 재사용)
const GRACE_PERIOD_MS = 3_000;
const WATCHDOG_MS = 10_000;
const MAX_PENDING_BYTES = 2 * 1024 * 1024;

function closeStream(key: string, stream: ActiveStream, error?: {
  status: number;
  code: CameraErrorCode;
  message: string;
}) {
  if (activeStreams.get(key) !== stream) return;
  activeStreams.delete(key);
  clearTimeout(stream.graceTimer);
  clearTimeout(stream.watchdogTimer);
  const child = stream.process;
  if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  for (const sub of stream.subscribers) {
    if (sub.writableEnded || sub.destroyed) continue;
    if (error && !sub.headersSent) {
      sub.type('application/json').status(error.status).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
    } else if (error) {
      sub.end();
    } else {
      sub.destroy();
    }
  }
  stream.subscribers.clear();
}

function removeSubscriber(key: string, stream: ActiveStream, res: Response) {
  const viewer = viewerKeys.get(res);
  if (viewer && viewers.get(viewer)?.response === res) viewers.delete(viewer);
  if (!stream.subscribers.delete(res) || activeStreams.get(key) !== stream) return;
  console.log(`[Camera] Subscriber left: ${key} — remaining: ${stream.subscribers.size}`);
  if (stream.subscribers.size === 0) {
    stream.graceTimer = setTimeout(() => closeStream(key, stream), GRACE_PERIOD_MS);
  }
}

function addSubscriber(key: string, stream: ActiveStream, res: Response, clientIp: string, req: Request) {
  clearTimeout(stream.graceTimer);
  stream.graceTimer = undefined;
  stream.subscribers.add(res);
  const token = typeof req.query.viewer === 'string' && viewerId.test(req.query.viewer) ? req.query.viewer : undefined;
  if (token) {
    const id = `${req.user!.id}:${token}`;
    const previous = viewers.get(id);
    if (previous) { removeSubscriber(previous.key, previous.stream, previous.response); previous.response.destroy(); }
    viewerKeys.set(res, id);
    viewers.set(id, { owner: req.user!.id, cameraId: req.params.id, response: res, key, stream, seenAt: Date.now() });
  }
  res.once('close', () => removeSubscriber(key, stream, res));
  console.log(`[Camera] Subscriber joined: ${key} (${clientIp}) — total: ${stream.subscribers.size}`);
}

process.on('SIGTERM', cleanupAllStreams);
process.on('SIGINT', cleanupAllStreams);
function cleanupAllStreams() {
  console.log(`[Camera] Server shutdown: cleaning up ${activeStreams.size} active stream(s)`);
  for (const [key, stream] of activeStreams) closeStream(key, stream);
}

async function getCameraConfigs(): Promise<CameraConfig[]> {
  const row = await prisma.globalSetting.findUnique({ where: { key: 'camera.configs' } });
  if (!row) return [];
  return JSON.parse(row.value as string) as CameraConfig[];
}

function authenticateStream(req: Request, res: Response, next: NextFunction): void {
  if (!req.headers.authorization && typeof req.query.token === 'string') req.headers.authorization = `Bearer ${req.query.token}`;
  void authenticate(req, res, next);
}
router.use(cameraMedia);
const discoveryUsers = new Set<string>();

router.post('/discover', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (req: Request, res: Response) => {
  const body = req.body as Partial<CameraConfig> & { manual?: boolean };
  if (!body || typeof body.ipAddress !== 'string' || !isIP(body.ipAddress.trim()) || !Number.isInteger(body.rtspPort)
    || Number(body.rtspPort) < 1 || Number(body.rtspPort) > 65535 || typeof body.username !== 'string' || body.username.length > 256 || /[\x00-\x1f\x7f]/.test(body.username)
    || (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 1024))
    || (body.streamPath !== undefined && typeof body.streamPath !== 'string') || (body.manual !== undefined && typeof body.manual !== 'boolean'))
    return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'IP 주소·포트·접속 정보를 확인하세요.' } });
  const owner = req.user!.id;
  if (discoveryUsers.has(owner) || discoveryUsers.size >= 4)
    return res.status(429).json({ success: false, error: { code: 'BUSY', message: '연결 확인 중입니다. 잠시 후 다시 시도하세요.' } });
  discoveryUsers.add(owner);
  const cancel = new AbortController();
  const abort = () => cancel.abort(); res.once('close', abort);
  try {
    const cameras = await getCameraConfigs();
    const previous = cameras.find(camera => camera.id === body.id);
    const password = !body.password || /^●+$/.test(body.password) ? previous?.password ?? '' : body.password;
    const ipAddress = body.ipAddress.trim();
    const known = cameras.filter(camera => camera.ipAddress === ipAddress && camera.rtspPort === body.rtspPort).map(camera => camera.streamPath);
    const paths = cameraPathCandidates(body.streamPath ?? '', known, body.manual === true);
    if (!paths.length) return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '영상 경로를 확인하세요.' } });
    const result = await discoverCamera({ ipAddress, rtspPort: Number(body.rtspPort), username: body.username, password }, paths,
      AbortSignal.any([cancel.signal, AbortSignal.timeout(12000)]));
    if ('streamPath' in result) return res.json({ success: true, data: { streamPath: result.streamPath } });
    const messages = { AUTH_ERROR: '아이디 또는 비밀번호를 확인하세요.', NETWORK_ERROR: '카메라에 연결할 수 없습니다. IP 주소·전원·네트워크를 확인하세요.',
      TIMEOUT: '카메라 응답 시간이 초과됐습니다. 연결 상태를 확인하세요.', PATH_NOT_FOUND: '영상 경로를 자동으로 찾지 못했습니다. 고급 설정에서 카메라 설명서의 경로를 입력해 확인하세요.' };
    return res.status(400).json({ success: false, error: { code: result.code, message: messages[result.code] } });
  } catch {
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '카메라 연결 정보를 확인하지 못했습니다.' } });
  } finally { res.off('close', abort); discoveryUsers.delete(owner); }
});
// ──────────────────────────────────────────────
// GET /api/camera/configs
// ──────────────────────────────────────────────
router.get('/configs', authenticateStream, async (_req: Request, res: Response) => {
  try {
    const cameras = await getCameraConfigs();
    const masked = cameras.map((c) => ({ ...c, password: c.password ? '●●●●●●' : '' }));
    return res.json({ success: true, data: masked });
  } catch (err) {
    console.error('[Camera] GET configs error:', err);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '카메라 설정 조회 실패' } });
  }
});

// ──────────────────────────────────────────────
// PUT /api/camera/configs
// ──────────────────────────────────────────────
router.put('/configs', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (req: Request, res: Response) => {
  try {
    const cameras = req.body as CameraConfig[];
    if (!Array.isArray(cameras)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '배열 형식이어야 합니다' } });
    }
    const previous = await getCameraConfigs();
    // A password edit belongs to the physical source, even with several display aliases.
    const credentials = new Map<string, Set<string>>();
    for (const camera of cameras) {
      if (camera.password && !/^●+$/.test(camera.password) && camera.password !== previous.find(existing => existing.id === camera.id)?.password) {
        const key = cameraSourceKey(camera); credentials.set(key, new Set([...(credentials.get(key) ?? []), camera.password]));
      }
    }
    if ([...credentials.values()].some(values => values.size > 1)) return res.status(400).json({ success: false, error: { code: 'CAMERA_CREDENTIAL_CONFLICT', message: '같은 카메라의 접속 비밀번호가 서로 다릅니다. 같은 값으로 입력하세요.' } });
    for (const camera of cameras) if (!camera.password || (typeof camera.password === 'string' && /^●+$/.test(camera.password))) camera.password = previous.find(existing => existing.id === camera.id)?.password ?? '';
    for (const camera of cameras) {
      const changed = credentials.get(cameraSourceKey(camera)); if (changed) camera.password = [...changed][0];
    }
    cameraSources(cameras); // Validate groups before saving; no partial configuration.
    const updatedBy = req.user?.username ?? 'unknown';
    await prisma.globalSetting.upsert({
      where:  { key: 'camera.configs' },
      update: { value: JSON.stringify(cameras), updatedBy },
      create: { key: 'camera.configs', value: JSON.stringify(cameras), updatedBy },
    });
    void reconcileCameraRelays(cameras).catch(() => console.warn('[Camera] Shared relay reconciliation pending; next playback will retry.'));
    return res.json({ success: true });
  } catch (err) {
    console.error('[Camera] PUT configs error:', err);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '카메라 설정 저장 실패' } });
  }
});

// ──────────────────────────────────────────────
// GET /api/camera/:id/status
// ──────────────────────────────────────────────
router.get('/:id/status', authenticateStream, async (req: Request, res: Response) => {
  const { id } = req.params;
  const cameras = await getCameraConfigs().catch(() => []);
  const camera = cameras.find(item => item.id === id && item.enabled);
  const source = camera && cameraSource(cameras, id);
  const thumb = req.query.thumb === '1';
  const stream = source && activeStreams.get(`${source.path}:${thumb ? 320 : camera!.width ?? 1280}:${thumb ? 1 : camera!.fps ?? 20}`);
  return res.json({
    success: true,
    data: {
      id,
      streaming: !!stream,
      subscriberCount: stream?.subscribers.size ?? 0,
      startedAt: stream?.startedAt ?? null,
    },
  });
});

router.post('/:id/stream/:viewer/keepalive', authenticate, (req, res) => {
  const viewer = viewers.get(`${req.user!.id}:${req.params.viewer}`);
  if (!viewer || viewer.cameraId !== req.params.id) return res.sendStatus(404);
  viewer.seenAt = Date.now(); return res.sendStatus(204);
});
router.delete('/:id/stream/:viewer', authenticate, (req, res) => {
  const key = `${req.user!.id}:${req.params.viewer}`;
  const viewer = viewers.get(key);
  if (viewer && viewer.cameraId === req.params.id) {
    viewers.delete(key); removeSubscriber(viewer.key, viewer.stream, viewer.response); viewer.response.destroy();
  }
  return res.sendStatus(204);
});

// ──────────────────────────────────────────────
// GET /api/camera/:id/stream?token=xxx
// 다중 구독자 지원 — 이미 실행 중인 FFmpeg에 구독자로 추가
// ──────────────────────────────────────────────
router.get('/:id/stream', authenticateStream, async (req: Request, res: Response) => {
  const { id } = req.params;
  const clientIp = req.ip ?? 'unknown';
  const isThumb = req.query.thumb === '1';

  if (!ffmpegPath) {
    return res.status(500).json({ success: false, error: { code: 'FFMPEG_ERROR' as CameraErrorCode, message: 'ffmpeg를 찾을 수 없습니다' } });
  }

  try {
    const cameras = await getCameraConfigs();
    if (req.aborted || res.destroyed || res.writableEnded) return;
    const camera = cameras.find((c) => c.id === id && c.enabled);
    if (!camera) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND' as CameraErrorCode, message: '카메라를 찾을 수 없거나 비활성 상태입니다' } });
    }

    const source = cameraSource(cameras, id);
    if (!source) return res.sendStatus(404);
    await ensureCameraRelay(source);
    if (req.aborted || res.destroyed || res.writableEnded) return;
    const width = isThumb ? 320 : (camera.width ?? 1280);
    const fps = isThumb ? 1 : (camera.fps ?? 20);
    const streamKey = `${source.path}:${width}:${fps}`;

    // 응답 헤더 설정 (write 전까지 실제 전송되지 않음)
    res.setHeader('Content-Type', 'multipart/x-mixed-replace; boundary=ffmpeg');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');

    const existing = activeStreams.get(streamKey);
    if (existing) {
      addSubscriber(streamKey, existing, res, clientIp, req);
      return;
    }

    // 새 FFmpeg 프로세스 시작
    const inputUrl = mediaRtsp(source);
    const ffmpegArgs = [
      '-loglevel', 'warning',
      '-rtsp_transport', 'tcp',
      '-i', inputUrl,
      '-vf', `scale=${width}:-2,fps=${fps}`,
      '-q:v', '3',
      '-threads', '4',
      '-f', 'mpjpeg',
      'pipe:1',
    ];

    console.log(`[Camera] Starting shared stream: ${streamKey} (${width}px / ${fps}fps)`);

    const ff = spawn(ffmpegPath, ffmpegArgs, { windowsHide: true });
    const stream: ActiveStream = {
      process: ff,
      subscribers: new Set(),
      startedAt: Date.now(),
    };
    activeStreams.set(streamKey, stream);
    addSubscriber(streamKey, stream, res, clientIp, req);

    // ── Watchdog: 10초간 데이터 없으면 FFmpeg 강제 종료
    const resetWatchdog = () => {
      clearTimeout(stream.watchdogTimer);
      stream.watchdogTimer = setTimeout(() => {
        console.log(`[Camera] Watchdog: no data for ${WATCHDOG_MS / 1000}s — killing FFmpeg (${streamKey})`);
        closeStream(streamKey, stream, {
          status: 504,
          code: 'TIMEOUT',
          message: '카메라 응답 없음',
        });
      }, WATCHDOG_MS);
    };
    resetWatchdog();

    // ── stdout → 전체 구독자 브로드캐스트
    let receivedData = false;
    ff.stdout.on('data', (chunk: Buffer) => {
      if (activeStreams.get(streamKey) !== stream) return;
      receivedData = true;
      resetWatchdog();
      for (const sub of stream.subscribers) {
        if (sub.writableEnded || sub.destroyed || sub.writableLength >= MAX_PENDING_BYTES) {
          removeSubscriber(streamKey, stream, sub);
          if (!sub.writableEnded && !sub.destroyed) sub.destroy();
          continue;
        }
        try {
          sub.write(chunk);
        } catch {
          removeSubscriber(streamKey, stream, sub);
          sub.destroy();
        }
      }
    });

    // ── stderr 오류 감지 (첫 영상 데이터 수신 전)
    let stderrBuf = '';
    ff.stderr.on('data', (data: Buffer) => {
      const msg = data.toString();
      const trimmed = msg.trim();
      if (trimmed) console.log(`[Camera:${streamKey}] ${trimmed.replace(/rtsp:\/\/[^\s/]*@/gi, 'rtsp://●●●@')}`);

      if (receivedData || activeStreams.get(streamKey) !== stream) return;
      stderrBuf = (stderrBuf + msg).slice(-4096);

      if (stderrBuf.includes('401') || stderrBuf.includes('Unauthorized')) {
        closeStream(streamKey, stream, { status: 401, code: 'AUTH_ERROR', message: '카메라 인증 실패 (ID/PW 확인)' });
      } else if (stderrBuf.includes('Connection refused') || stderrBuf.includes('No route to host') || stderrBuf.includes('Connection timed out')) {
        closeStream(streamKey, stream, { status: 502, code: 'NETWORK_ERROR', message: '카메라에 접속할 수 없습니다 (IP/포트 확인)' });
      }
    });

    ff.once('error', (err) => {
      console.error(`[Camera] FFmpeg error: ${streamKey} (${err.name})`);
      closeStream(streamKey, stream, { status: 500, code: 'FFMPEG_ERROR', message: 'FFmpeg 실행 실패' });
    });
    ff.once('close', (code, signal) => {
      console.log(`[Camera] Stream ended: ${streamKey} (code=${code}, signal=${signal})`);
      closeStream(streamKey, stream, { status: 502, code: 'STREAM_ENDED', message: '카메라 영상 연결 종료' });
    });

  } catch (err) {
    console.error('[Camera] Stream error:', err);
    if (!res.headersSent && !res.destroyed) {
      return res.type('application/json').status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' as CameraErrorCode, message: '스트림 시작 실패' } });
    }
  }
});

export default router;
