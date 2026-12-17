import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const legacyCameraId = 'cam-1775703291746';
export interface SourceCamera { id: string; ipAddress: string; rtspPort: number; streamPath: string; username: string; password: string; enabled?: boolean }
export interface CameraSource { key: string; path: string; camera: SourceCamera; aliases: string[] }
function legacySourceKey(): string | undefined {
  try { return JSON.parse(readFileSync(process.env.CAMERA_SETTINGS_FILE || path.resolve(__dirname, '../../../..', 'agent-runtime/camera/transport.json'), 'utf8').replace(/^\uFEFF/, '')).legacySourceKey; }
  catch { return undefined; }
}
export function cameraSourceKey(camera: SourceCamera): string {
  // Stream paths are case-sensitive. Viewer IDs, labels and zoom are not sources.
  return createHash('sha256').update(JSON.stringify([camera.ipAddress.trim().toLowerCase(), camera.rtspPort, camera.streamPath, camera.username])).digest('hex').slice(0, 16);
}
export function cameraSources(cameras: SourceCamera[], installed = process.env.CAMERA_SHARED === '1', legacyKey = installed ? undefined : legacySourceKey()): CameraSource[] {
  const groups = new Map<string, SourceCamera[]>();
  for (const camera of cameras.filter(camera => camera.enabled !== false)) {
    const key = cameraSourceKey(camera); groups.set(key, [...groups.get(key) ?? [], camera]);
  }
  return [...groups].map(([key, members]) => {
    const sorted = [...members].sort((a, b) => a.id.localeCompare(b.id));
    if (new Set(sorted.map(member => member.password).filter(Boolean)).size > 1) throw new Error('CAMERA_CREDENTIAL_CONFLICT');
    // Legacy pilot's password can be empty in DB while another alias holds it.
    const camera = sorted.find(member => member.password) ?? sorted[0];
    const legacy = !installed && (legacyKey ? legacyKey === key : cameras.some(item => item.id === legacyCameraId && cameraSourceKey(item) === key));
    return { key, path: legacy ? 'camera60' : 'cam-' + key, camera, aliases: members.map(member => member.id) };
  });
}
export function cameraSource(cameras: SourceCamera[], id: string): CameraSource | undefined {
  return cameraSources(cameras).find(source => source.aliases.includes(id));
}
// TP-Link style cameras publish a light sub stream beside the main one.
export function subStreamPath(streamPath: string): string | undefined {
  return /^\/(?:.*\/)?stream1$/.test(streamPath) ? streamPath.slice(0, -1) + '2' : undefined;
}
// The on-demand high quality path, when the default path is the camera's sub stream.
export function highQualityPath(source: CameraSource): string | undefined {
  return subStreamPath(source.camera.streamPath) ? source.path + 'hd' : undefined;
}
const encoder = (input: string, output: string) => `ffmpeg -hide_banner -loglevel warning -nostdin -rtsp_transport tcp -i rtsp://127.0.0.1:8554/${input} -map 0:v:0 -an -vf scale=1280:-2,fps=20 -pix_fmt yuv420p -c:v libx264 -preset veryfast -tune zerolatency -profile:v baseline -g 20 -keyint_min 20 -sc_threshold 0 -threads 2 -crf 21 -maxrate 3000k -bufsize 3000k -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/${output}`;
// Every command field is explicit so an existing path is patched when the layout changes.
export function relayPathConfiguration(source: CameraSource) {
  const camera = source.camera;
  if (!isIP(camera.ipAddress.trim()) || !Number.isInteger(camera.rtspPort) || camera.rtspPort < 1 || camera.rtspPort > 65535
    || !camera.streamPath.startsWith('/') || /[\x00-\x20\x7f#]/.test(camera.streamPath)) throw new Error('CAMERA_CONFIGURATION_INVALID');
  const host = camera.ipAddress.includes(':') ? `[${camera.ipAddress.trim()}]` : camera.ipAddress.trim();
  const credentials = camera.username ? `${encodeURIComponent(camera.username)}:${encodeURIComponent(camera.password)}@` : '';
  const origin = `rtsp://${credentials}${host}:${camera.rtspPort}`;
  const raw = source.path + 'raw', sub = subStreamPath(camera.streamPath);
  if (!sub) return {
    [source.path]: { source: 'publisher' },
    [raw]: { source: origin + camera.streamPath, rtspTransport: 'tcp', sourceOnDemand: false, runOnOnline: encoder(raw, source.path), runOnOnlineRestart: true },
  };
  // Default viewing copies the sub stream without decoding; only high quality viewers start the encoder.
  const light = source.path + 'sub', high = source.path + 'hd';
  return {
    [source.path]: { source: 'publisher' },
    [raw]: { source: origin + camera.streamPath, rtspTransport: 'tcp', sourceOnDemand: false, runOnOnline: '', runOnOnlineRestart: false },
    [light]: { source: origin + sub, rtspTransport: 'tcp', sourceOnDemand: false, runOnOnline: `ffmpeg -hide_banner -loglevel warning -nostdin -rtsp_transport tcp -i rtsp://127.0.0.1:8554/${light} -map 0:v:0 -an -c:v copy -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/${source.path}`, runOnOnlineRestart: true },
    [high]: { source: 'publisher', runOnDemand: encoder(raw, high), runOnDemandRestart: true, runOnDemandStartTimeout: '20s', runOnDemandCloseAfter: '15s' },
  };
}
