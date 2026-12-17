import { Router, text } from 'express';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { authenticate } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { cameraSource, highQualityPath, legacyCameraId, type CameraSource } from '../lib/cameraSources';
import { ensureCameraRelay } from '../lib/cameraRelay';

export const sharedCameraId = legacyCameraId;
export const mediaSettingsFile = process.env.CAMERA_SETTINGS_FILE || path.resolve(__dirname, '../../../..', 'agent-runtime/camera/transport.json');
export const mediaRtsp = (source: CameraSource) => `rtsp://127.0.0.1:${process.env.CAMERA_RTSP_PORT || 8554}/${source.path}`;
type Settings = { mode: 'webrtc' | 'hls' | 'legacy'; turnUrl?: string; turnSecret?: string };
export function mediaSettings(): Settings {
  try {
    const value = JSON.parse(readFileSync(mediaSettingsFile, 'utf8').replace(/^\uFEFF/, ''));
    return { ...value, mode: ['webrtc', 'hls', 'legacy'].includes(value.mode) ? value.mode : 'hls' };
  } catch { return { mode: 'hls' }; }
}
const router = Router();
const mediaHttp = `http://127.0.0.1:${process.env.CAMERA_WHEP_PORT || 8889}`;
const sessions = new Map<string, { owner: string; cameraId: string; resource: string; createdAt: number }>();
const pending = new Map<string, number>();
const sessionId = /^[a-f0-9-]{36}$/i;
const hlsAsset = /^[\da-z_-]+\.(?:m3u8|mp4|m4s)$/i;
// A browser crash cannot leave ownership records or upstream readers indefinitely.
const cleanupTimer = setInterval(() => {
  for (const [key, session] of sessions) if (Date.now() - session.createdAt > 90000) {
    sessions.delete(key);
    void fetch(mediaHttp + session.resource, { method: 'DELETE', signal: AbortSignal.timeout(3000) }).catch(() => undefined);
  }
}, 15000);
cleanupTimer.unref();

async function enabled(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) {
  if (process.env.CAMERA_HLS_PILOT === '0') return res.sendStatus(404);
  try {
    const row = await prisma.globalSetting.findUnique({ where: { key: 'camera.configs' } });
    const configs = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value;
    if (!Array.isArray(configs) || !configs.some(c => c.id === req.params.id && c.enabled)) return res.sendStatus(404);
    const source = cameraSource(configs, req.params.id);
    if (!source) return res.sendStatus(404);
    await ensureCameraRelay(source);
    res.locals.cameraSource = source;
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  } catch { return res.sendStatus(503); }
}
function mediaCookie(req: import('express').Request, _res: import('express').Response, next: import('express').NextFunction) {
  if (!req.headers.authorization && typeof req.cookies?.camera_pilot_access === 'string') req.headers.authorization = `Bearer ${req.cookies.camera_pilot_access}`;
  next();
}
router.get('/:id/playback', authenticate, enabled, (req, res) => {
  const settings = mediaSettings();
  const iceServers = [];
  const publicRelay = /^turns:[a-z\d.-]+:\d+\?transport=tcp$/i.test(settings.turnUrl ?? '');
  const privateRelay = /^turn:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}:10000\?transport=tcp$/.test(settings.turnUrl ?? '');
  if (settings.mode === 'webrtc' && settings.turnSecret && (publicRelay || privateRelay)) {
    const username = `${Math.floor(Date.now() / 1000) + 3600}:${req.user!.id}`;
    iceServers.push({ urls: settings.turnUrl, username, credential: createHmac('sha1', settings.turnSecret).update(username).digest('base64') });
  }
  // High quality is offered only over WebRTC; HLS always serves the fast default path.
  const highQuality = settings.mode === 'webrtc' && !!highQualityPath(res.locals.cameraSource as CameraSource);
  res.json({ success: true, data: { mode: settings.mode, iceServers, relayOnly: iceServers.length > 0, highQuality } });
});
router.post('/:id/hls/session', authenticate, enabled, (req, res) => {
  const token = req.headers.authorization!.slice(7);
  return res.cookie('camera_pilot_access', token, { httpOnly: true, sameSite: 'strict', secure: req.secure || req.get('x-forwarded-proto') === 'https', path: '/api/camera' }).json({ success: true });
});
router.get('/:id/hls/:asset', mediaCookie, authenticate, enabled, async (req, res) => {
  if (!hlsAsset.test(req.params.asset)) return res.sendStatus(404);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]);
  const onClose = () => abort.abort();
  res.once('close', onClose);
  try {
    const url = new URL('http://127.0.0.1:' + (process.env.CAMERA_HLS_PORT || 8888) + '/' +
      (res.locals.cameraSource as CameraSource).path + '/' + req.params.asset);
    for (const key of ['session', '_HLS_msn', '_HLS_part', '_HLS_skip']) if (typeof req.query[key] === 'string') url.searchParams.set(key, req.query[key] as string);
    const upstream = await fetch(url, { signal });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      if (!res.destroyed) res.sendStatus(502);
      return;
    }
    const contentType = upstream.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    // Read the fetch body directly so a rejected read stays in this request.
    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(value)) await once(res, 'drain', { signal });
      }
      res.end();
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    if (abort.signal.aborted || res.destroyed) return;
    console.warn('[Camera HLS] asset request failed', {
      at: new Date().toISOString(),
      cameraId: req.params.id,
      asset: req.params.asset,
      reason: error instanceof Error ? error.name : 'UnknownError',
    });
    if (res.headersSent) res.destroy();
    else {
      res.removeHeader('Content-Type');
      res.sendStatus(502);
    }
  } finally {
    res.off('close', onClose);
    // Release the upstream socket on partial responses and downstream write failures.
    abort.abort();
  }
});
router.post('/:id/rtc', authenticate, enabled, text({ type: 'application/sdp', limit: '128kb' }), async (req, res) => {
  if (mediaSettings().mode !== 'webrtc') return res.sendStatus(404);
  if (typeof req.body !== 'string' || !req.body.startsWith('v=0') || !req.body.includes('m=video')) return res.sendStatus(400);
  const owner = req.user!.id;
  const source = res.locals.cameraSource as CameraSource;
  if (sessions.size + [...pending.values()].reduce((a, b) => a + b, 0) >= 128 || [...sessions.values()].filter(s => s.owner === owner).length + (pending.get(owner) ?? 0) >= 12) return res.sendStatus(429);
  pending.set(owner, (pending.get(owner) ?? 0) + 1);
  let resource: string | undefined;
  let handedOff = false;
  const cleanup = async () => { if (resource) await fetch(mediaHttp + resource, { method: 'DELETE', signal: AbortSignal.timeout(3000) }).catch(() => undefined); };
  try {
    // The encoder starts on the first high quality viewer and waits for a main stream key frame.
    const high = req.query.quality === 'hd' ? highQualityPath(source) : undefined, target = high ?? source.path;
    const upstream = await fetch(mediaHttp + '/' + target + '/whep', { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: req.body, signal: AbortSignal.timeout(high ? 25000 : 6000) });
    const location = upstream.headers.get('location');
    if (location) {
      const parsed = new URL(location, mediaHttp);
      const prefix = '/' + target + '/whep/';
      if (parsed.origin === mediaHttp && parsed.pathname.startsWith(prefix) && /^[a-z\d-]+$/i.test(parsed.pathname.slice(prefix.length))) resource = parsed.pathname;
    }
    if (!upstream.ok || !resource) { await upstream.body?.cancel(); return res.sendStatus(502); }
    const sdp = await upstream.text();
    if (res.destroyed) return;
    const key = randomUUID();
    sessions.set(key, { owner: req.user!.id, cameraId: req.params.id, resource, createdAt: Date.now() });
    res.once('close', () => { if (!res.writableFinished) { sessions.delete(key); void cleanup(); } });
    res.json({ success: true, data: { sdp, session: key } });
    handedOff = true;
  } catch { if (!res.destroyed) res.sendStatus(502); }
  finally { const count = (pending.get(owner) ?? 1) - 1; if (count) pending.set(owner, count); else pending.delete(owner); if (!handedOff) await cleanup(); }
});
router.post('/:id/rtc/:session/keepalive', authenticate, enabled, (req, res) => {
  const session = sessions.get(req.params.session);
  if (!session) return res.sendStatus(404);
  if (session.owner !== req.user!.id || session.cameraId !== req.params.id) return res.sendStatus(403);
  session.createdAt = Date.now();
  return res.json({ success: true });
});
router.delete('/:id/rtc/:session', authenticate, async (req, res) => {
  if (!sessionId.test(req.params.session)) return res.sendStatus(404);
  const session = sessions.get(req.params.session);
  if (!session) return res.sendStatus(204);
  if (session.owner !== req.user!.id || session.cameraId !== req.params.id) return res.sendStatus(403);
  try { await fetch(mediaHttp + session.resource, { method: 'DELETE', signal: AbortSignal.timeout(3000) }); sessions.delete(req.params.session); return res.sendStatus(204); }
  catch { return res.sendStatus(502); }
});
export default router;
