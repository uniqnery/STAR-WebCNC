import { afterEach, expect, it, vi } from 'vitest';
import net, { type Server, type Socket } from 'node:net';
import { createHash } from 'node:crypto';
import { cameraPathCandidates, discoverCamera, probeCamera } from '../src/lib/cameraDiscovery';
const servers: Server[] = [], sockets = new Set<Socket>();
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
async function fixture(handler: (request: string, socket: Socket) => void) {
  const server = net.createServer(socket => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
    let pending = '';
    socket.on('data', bytes => { pending += bytes.toString(); let end: number;
      while ((end = pending.indexOf('\r\n\r\n')) >= 0) { const request = pending.slice(0, end); pending = pending.slice(end + 4); handler(request, socket); }
    });
  });
  servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { ipAddress: '127.0.0.1', rtspPort: (server.address() as net.AddressInfo).port, username: 'admin', password: 'test-password' };
}
function respond(socket: Socket, request: string, status: string, extra = '', body = '') {
  const sequence = request.match(/CSeq:\s*(\d+)/i)?.[1];
  socket.write(`RTSP/1.0 ${status}\r\nCSeq: ${sequence}\r\n${extra}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}
afterEach(async () => { for (const socket of sockets) socket.destroy(); for (const server of servers.splice(0)) await new Promise<void>(resolve => server.close(() => resolve())); });
it('finds the case-sensitive video path using Digest auth without SETUP or PLAY', async () => {
  const requests: string[] = [];
  const endpoint = await fixture((request, socket) => {
    requests.push(request.split(' ')[0]);
    if (!request.includes('Authorization:')) return respond(socket, request, '401 Unauthorized', 'WWW-Authenticate: Digest realm="camera", nonce="n1"\r\n');
    const uri = request.split(' ')[1];
    if (request.includes('algorithm=')) return respond(socket, request, '401 Unauthorized');
    const expected = md5(`${md5('admin:camera:test-password')}:n1:${md5('DESCRIBE:' + uri)}`);
    if (!request.includes(`response="${expected}"`)) return respond(socket, request, '401 Unauthorized');
    if (!uri.endsWith('/stream1')) return respond(socket, request, '404 Stream Not Found');
    respond(socket, request, '200 OK', 'Content-Type: application/sdp\r\n', 'v=0\r\nm=video 0 RTP/AVP 96\r\n');
  });
  expect(await discoverCamera(endpoint, ['/Stream1', '/stream1'], AbortSignal.timeout(3000))).toEqual({ streamPath: '/stream1' });
  expect(requests).toEqual(['DESCRIBE', 'DESCRIBE', 'DESCRIBE', 'DESCRIBE']);
});
it('supports Basic auth and requires a video description', async () => {
  const endpoint = await fixture((request, socket) => {
    if (!request.includes('Authorization: Basic ' + Buffer.from('admin:test-password').toString('base64')))
      return respond(socket, request, '401 Unauthorized', 'WWW-Authenticate: Basic realm="camera"\r\n');
    respond(socket, request, '200 OK', '', 'v=0\r\nm=audio 0 RTP/AVP 0\r\n');
  });
  expect(await probeCamera({ ...endpoint, streamPath: '/stream1' })).toEqual({ ok: false, code: 'PATH_NOT_FOUND' });
});
it('supports SHA-256 digest with qop=auth', async () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const endpoint = await fixture((request, socket) => {
    if (!request.includes('Authorization:')) return respond(socket, request, '401 Unauthorized', 'WWW-Authenticate: Digest realm="camera", nonce="n2", algorithm=SHA-256, qop="auth"\r\n');
    const uri=request.split(' ')[1], cnonce=request.match(/cnonce="([^"]+)"/)?.[1];
    const answer=sha(`${sha('admin:camera:test-password')}:n2:00000001:${cnonce}:auth:${sha('DESCRIBE:'+uri)}`);
    if (!request.includes(`response="${answer}"`)) return respond(socket,request,'401 Unauthorized');
    respond(socket,request,'200 OK','','v=0\r\nm=video 0 RTP/AVP 96\r\n');
  });
  expect(await probeCamera({ ...endpoint, streamPath: '/stream1' })).toEqual({ ok: true });
});
it('reports timeout and closes an unresponsive connection', async () => {
  const endpoint=await fixture(()=>{});
  expect(await probeCamera({...endpoint,streamPath:'/stream1'},undefined,50)).toEqual({ok:false,code:'TIMEOUT'});
});
it('stops after one rejected password, rather than trying it on all paths', async () => {
  const probe=vi.fn(async()=>({ok:false as const,code:'AUTH_ERROR' as const}));
  const endpoint={ipAddress:'127.0.0.1',rtspPort:554,username:'admin',password:'wrong'};
  expect(await discoverCamera(endpoint,['/a','/b'],AbortSignal.timeout(1000),probe)).toEqual({code:'AUTH_ERROR'});
  expect(probe).toHaveBeenCalledTimes(1);
});
it('prefers known paths, rejects header injection, and leaves manual case untouched',()=>{
  expect(cameraPathCandidates('', ['/stream1','/stream1'])[0]).toBe('/stream1');
  expect(cameraPathCandidates('/Streaming/Channels/101', ['/stream1'], true)).toEqual(['/Streaming/Channels/101']);
  expect(cameraPathCandidates('/x\r\nAuthorization: x', [], true)).toEqual([]);
});
