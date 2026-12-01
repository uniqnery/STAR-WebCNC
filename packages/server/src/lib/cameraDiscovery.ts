import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';

export type CameraProbeCode = 'AUTH_ERROR' | 'NETWORK_ERROR' | 'TIMEOUT' | 'PATH_NOT_FOUND';
export interface CameraEndpoint { ipAddress: string; rtspPort: number; username: string; password: string; streamPath: string }
export type ProbeResult = { ok: true } | { ok: false; code: CameraProbeCode };
const digest = (algorithm: string, text: string) => createHash(algorithm).update(text).digest('hex');
const quote = (text: string) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// DESCRIBE inspects the video description only: no SETUP/PLAY/encoder process.
export async function probeCamera(camera: CameraEndpoint, signal?: AbortSignal, timeoutMs = 2500): Promise<ProbeResult> {
  const socket = new net.Socket();
  const host = net.isIP(camera.ipAddress) === 6 ? `[${camera.ipAddress}]` : camera.ipAddress;
  const uri = `rtsp://${host}:${camera.rtspPort}${camera.streamPath}`;
  const abort = () => socket.destroy();
  signal?.addEventListener('abort', abort, { once: true });
  const exchange = (authorization: string | undefined, sequence: number) => new Promise<{ status: number; headers: string; body: string }>((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    const cleanup = () => { clearTimeout(timer); socket.off('data', data); socket.off('error', failed); socket.off('close', closed); };
    const failed = () => { cleanup(); reject(new Error('NETWORK_ERROR')); };
    const closed = () => { cleanup(); reject(new Error(signal?.aborted ? 'TIMEOUT' : 'NETWORK_ERROR')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('TIMEOUT')); socket.destroy(); }, timeoutMs);
    const data = (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length > 131072) { failed(); return; }
      const end = bytes.indexOf('\r\n\r\n');
      if (end < 0) return;
      const headers = bytes.subarray(0, end).toString();
      const length = Number(headers.match(/(?:^|\r\n)Content-Length:\s*(\d+)/i)?.[1] ?? 0);
      if (length > 131072) { failed(); return; }
      if (bytes.length < end + 4 + length) return;
      cleanup();
      resolve({ status: Number(headers.match(/^RTSP\/1\.0 (\d+)/)?.[1] ?? 0), headers, body: bytes.subarray(end + 4, end + 4 + length).toString() });
    };
    socket.on('data', data); socket.once('error', failed); socket.once('close', closed);
    socket.write(`DESCRIBE ${uri} RTSP/1.0\r\nCSeq: ${sequence}\r\nAccept: application/sdp\r\n${authorization ? `Authorization: ${authorization}\r\n` : ''}\r\n`);
  });
  try {
    if (signal?.aborted) return { ok: false, code: 'TIMEOUT' };
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('TIMEOUT')); socket.destroy(); }, timeoutMs);
      const cleanup = () => { clearTimeout(timer); socket.off('connect', ready); socket.off('error', failed); socket.off('close', closed); };
      const ready = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('NETWORK_ERROR')); };
      const closed = () => { cleanup(); reject(new Error('TIMEOUT')); };
      socket.once('connect', ready); socket.once('error', failed); socket.once('close', closed);
      socket.connect(camera.rtspPort, camera.ipAddress);
    });
    let response = await exchange(undefined, 1);
    if (response.status === 401) {
      const challenge = response.headers.match(/(?:^|\r\n)WWW-Authenticate:\s*Digest ([^\r\n]+)/i)?.[1];
      let authorization: string;
      if (challenge) {
        const field = (name: string) => challenge.match(new RegExp(`(?:^|[,\\s])${name}=(?:"([^"]*)"|([^,\\s]+))`, 'i'))?.slice(1).find(v => v !== undefined);
        const realm = field('realm'), nonce = field('nonce'), advertisedAlgorithm = field('algorithm'), algorithm = (advertisedAlgorithm || 'MD5').toUpperCase(), qop = field('qop');
        if (realm === undefined || !nonce || !['MD5', 'MD5-SESS', 'SHA-256', 'SHA-256-SESS'].includes(algorithm) || (qop && !qop.split(',').map(s => s.trim()).includes('auth')))
          return { ok: false, code: 'AUTH_ERROR' };
        const hash = algorithm.startsWith('SHA-256') ? 'sha256' : 'md5';
        const cnonce = randomBytes(12).toString('hex');
        let ha1 = digest(hash, `${camera.username}:${realm}:${camera.password}`);
        if (algorithm.endsWith('-SESS')) ha1 = digest(hash, `${ha1}:${nonce}:${cnonce}`);
        const ha2 = digest(hash, `DESCRIBE:${uri}`);
        const answer = digest(hash, qop ? `${ha1}:${nonce}:00000001:${cnonce}:auth:${ha2}` : `${ha1}:${nonce}:${ha2}`);
        authorization = `Digest username="${quote(camera.username)}", realm="${quote(realm)}", nonce="${quote(nonce)}", uri="${quote(uri)}", response="${answer}"`;
        if (advertisedAlgorithm) authorization += `, algorithm=${algorithm}`;
        if (qop) authorization += `, qop=auth, nc=00000001, cnonce="${cnonce}"`;
        else if (algorithm.endsWith('-SESS')) authorization += `, cnonce="${cnonce}"`;
        const opaque = field('opaque'); if (opaque) authorization += `, opaque="${quote(opaque)}"`;
      } else if (/WWW-Authenticate:\s*Basic/i.test(response.headers)) {
        authorization = 'Basic ' + Buffer.from(`${camera.username}:${camera.password}`).toString('base64');
      } else return { ok: false, code: 'AUTH_ERROR' };
      response = await exchange(authorization, 2);
    }
    if (response.status === 401 || response.status === 403) return { ok: false, code: 'AUTH_ERROR' };
    return response.status === 200 && /(?:^|\r?\n)m=video\s/i.test(response.body) ? { ok: true } : { ok: false, code: 'PATH_NOT_FOUND' };
  } catch (error) {
    return { ok: false, code: error instanceof Error && error.message === 'TIMEOUT' ? 'TIMEOUT' : 'NETWORK_ERROR' };
  } finally { signal?.removeEventListener('abort', abort); socket.destroy(); }
}

export function cameraPathCandidates(input: string, known: string[], manual = false): string[] {
  const paths = manual ? [input] : [...known, input, '/stream1', '/stream2', '/Streaming/Channels/101', '/cam/realmonitor?channel=1&subtype=0', '/live/ch00_0', '/h264Preview_01_main'];
  return [...new Set(paths.filter(path => typeof path === 'string' && path.startsWith('/') && path.length <= 1024 && !/[\x00-\x20\x7f#]/.test(path)))].slice(0, 12);
}
export async function discoverCamera(camera: Omit<CameraEndpoint, 'streamPath'>, candidates: string[], signal: AbortSignal,
  probe: typeof probeCamera = probeCamera): Promise<{ streamPath: string } | { code: CameraProbeCode }> {
  for (const streamPath of candidates) {
    if (signal.aborted) return { code: 'TIMEOUT' };
    const result = await probe({ ...camera, streamPath }, signal);
    if (result.ok) return { streamPath };
    // One supplied password only; do not retry rejected credentials on every path.
    if (result.code !== 'PATH_NOT_FOUND') return { code: result.code };
  }
  return { code: 'PATH_NOT_FOUND' };
}
