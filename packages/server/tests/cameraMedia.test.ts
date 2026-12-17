import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const mock = vi.hoisted(() => ({ account: vi.fn(), settings: vi.fn(), mode: 'webrtc', turnUrl: 'turns:camera.example.test:10000?transport=tcp' }));
vi.mock('../src/lib/prisma', () => ({ prisma: { user: { findUnique: mock.account }, globalSetting: { findUnique: mock.settings } } }));
vi.mock('../src/lib/cameraRelay', () => ({ ensureCameraRelay: vi.fn(async () => {}) }));
vi.mock('node:fs', async original => { const fs = await original<typeof import('node:fs')>(); return { ...fs, readFileSync: (file: any, ...args: any[]) => String(file).endsWith('transport.json') ? JSON.stringify({ mode: mock.mode, turnUrl: mock.turnUrl, turnSecret: 'test-private-secret' }) : (fs.readFileSync as any)(file, ...args) }; });
import router, { sharedCameraId } from '../src/routes/cameraMedia';
import { generateAccessToken } from '../src/auth/jwt';
const nativeFetch = globalThis.fetch;
const account = { id: 'camera-test', username: 'test', role: 'USER' as const, isActive: true, isApproved: true, authVersion: 0 };
let server: Server, base: string;
const token = (id = account.id) => generateAccessToken({ userId: id, username: 'test', role: 'USER', authVersion: 0 });
const request = (route: string, init: RequestInit = {}, id = account.id) => nativeFetch(base + route, { ...init, headers: { Authorization: `Bearer ${token(id)}`, ...init.headers } });
beforeAll(async () => { const app = express(); app.use('/camera', router); server = createServer(app); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/camera/${sharedCameraId}`; });
afterAll(async () => { server.closeIdleConnections(); await new Promise<void>(r => server.close(() => r())); });
beforeEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); mock.mode = 'webrtc'; mock.turnUrl = 'turns:camera.example.test:10000?transport=tcp'; mock.account.mockResolvedValue(account); mock.settings.mockResolvedValue({ value: JSON.stringify([{ id: sharedCameraId, enabled: true, ipAddress: '192.168.0.60', rtspPort: 554, streamPath: '/stream1', username: 'admin', password: 'test' }]) }); });
it('requires an active account and never exposes the TURN signing secret', async () => {
  expect((await nativeFetch(base + '/playback')).status).toBe(401);
  const data = await (await request('/playback')).text(); expect(data).toContain('turns:'); expect(data).not.toContain('test-private-secret');
  mock.account.mockResolvedValue({ ...account, isActive: false }); expect((await request('/playback')).status).toBe(403);
});
it('supports immediate HLS rollback without returning relay credentials', async () => {
  mock.mode = 'hls'; const body = await (await request('/playback')).json(); expect(body.data).toEqual({ mode: 'hls', iceServers: [], relayOnly: false, highQuality: false });
  expect((await request('/rtc', { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: 'v=0\r\nm=video' })).status).toBe(404);
});
it('issues temporary credentials for the private Tailscale TURN endpoint', async () => {
  mock.turnUrl = 'turn:100.100.20.1:10000?transport=tcp';
  const response = await request('/playback'), text = await response.text();
  const data = JSON.parse(text).data;
  expect(data.relayOnly).toBe(true); expect(data.iceServers[0].urls).toBe(mock.turnUrl);
  expect(text).not.toContain('test-private-secret');
});
it('rejects non-Tailscale plaintext relay URLs', async () => {
  mock.turnUrl = 'turn:8.8.8.8:10000?transport=tcp';
  const data = (await (await request('/playback')).json()).data;
  expect(data.iceServers).toEqual([]);
});
it('deletes only the session owned by the requesting account', async () => {
  const upstream = vi.fn(async (_url: any, init: any) => init?.method === 'POST' ? new Response('answer', { status: 201, headers: { Location: '/camera60/whep/abc-def' } }) : new Response(null, { status: 204 })); vi.stubGlobal('fetch', upstream);
  const response = await request('/rtc', { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: 'v=0\r\nm=video' });
  expect(response.status).toBe(200); const session = (await response.json()).data.session;
  expect((await request('/rtc/' + session + '/keepalive', { method: 'POST' })).status).toBe(200);
  mock.account.mockResolvedValue({ ...account, id: 'other' }); expect((await request('/rtc/' + session, { method: 'DELETE' }, 'other')).status).toBe(403);
  expect((await request('/rtc/' + session + '/keepalive', { method: 'POST' }, 'other')).status).toBe(403);
  mock.account.mockResolvedValue(account); expect((await request('/rtc/' + session, { method: 'DELETE' })).status).toBe(204);
  expect(upstream.mock.calls.some(([url, init]) => String(url).endsWith('/abc-def') && init.method === 'DELETE')).toBe(true);
});
it('routes only explicit high quality requests to the on-demand path', async () => {
  expect((await (await request('/playback')).json()).data.highQuality).toBe(true);
  const upstream = vi.fn(async (url: any, init: any) => init?.method === 'POST'
    ? new Response('answer', { status: 201, headers: { Location: new URL(String(url)).pathname + '/abc-def' } }) : new Response(null, { status: 204 })); vi.stubGlobal('fetch', upstream);
  const rtc = (query: string) => request('/rtc' + query, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: 'v=0\r\nm=video' });
  expect((await rtc('?quality=hd')).status).toBe(200); expect(String(upstream.mock.calls[0][0])).toMatch(/\/camera60hd\/whep$/);
  expect((await rtc('?quality=other')).status).toBe(200); expect(String(upstream.mock.calls[1][0])).toMatch(/\/camera60\/whep$/);
  // A forged location for the other path is not accepted as the session resource.
  upstream.mockImplementationOnce(async () => new Response('answer', { status: 201, headers: { Location: '/camera60/whep/abc-def' } }));
  expect((await rtc('?quality=hd')).status).toBe(502);
  mock.settings.mockResolvedValue({ value: JSON.stringify([{ id: sharedCameraId, enabled: true, ipAddress: '192.168.0.60', rtspPort: 554, streamPath: '/h264/main', username: 'admin', password: 'test' }]) });
  expect((await (await request('/playback')).json()).data.highQuality).toBe(false);
  expect((await rtc('?quality=hd')).status).toBe(200); expect(String(upstream.mock.calls.at(-1)?.[0])).toMatch(/\/camera60\/whep$/);
});
it('rejects disabled cameras and unsafe HLS asset paths', async () => {
  expect((await request('/hls/private.env')).status).toBe(404);
  mock.settings.mockResolvedValue({ value: '[]' }); expect((await request('/playback')).status).toBe(404);
});

it('returns a camera-only error when the upstream times out before sending any media bytes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
    start(controller) { setTimeout(() => controller.error(new DOMException('upstream timeout', 'TimeoutError')), 35); },
  }), { headers: { 'Content-Type': 'video/mp4' } })));
  expect((await request('/hls/part.m4s')).status).toBe(502);
  expect((await request('/playback')).status).toBe(200);
});

it('ends only the failed HLS response when a timeout follows a streamed chunk', async () => {
  let timeOut = () => {};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      timeOut = () => controller.error(new DOMException('upstream timeout', 'TimeoutError'));
    },
  }), { headers: { 'Content-Type': 'video/mp4' } })));
  const wsServer = new WebSocketServer({ server, path: '/camera-test-ws' });
  wsServer.on('connection', connection => connection.on('message', message => connection.send(message)));
  const socket = new WebSocket(base.replace(/^http(.*)\/camera\/[^/]+$/, 'ws$1/camera-test-ws'));
  try {
    await once(socket, 'open');
    const response = await request('/hls/part.m4s');
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    expect((await reader.read()).value).toEqual(new Uint8Array([1, 2, 3]));
    timeOut();
    await expect(reader.read()).rejects.toThrow();
    expect((await request('/playback')).status).toBe(200);
    const echo = once(socket, 'message');
    socket.send('still-open');
    expect(String((await echo)[0])).toBe('still-open');
  } finally {
    socket.terminate();
    await new Promise<void>(resolve => wsServer.close(() => resolve()));
  }
});

it('forwards the HLS query and all media bytes on success', async () => {
  const upstream = vi.fn(async (_url: URL) => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'video/mp4' } }));
  vi.stubGlobal('fetch', upstream);
  const response = await request('/hls/part.m4s?_HLS_msn=7&_HLS_part=2&unexpected=ignore');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('video/mp4');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  const url = new URL(String(upstream.mock.calls[0][0]));
  expect([...url.searchParams.entries()]).toEqual([['_HLS_msn', '7'], ['_HLS_part', '2']]);
});

it('cancels the upstream when the viewing client disconnects', async () => {
  let sawAbort: () => void = () => {};
  const aborted = new Promise<void>(resolve => { sawAbort = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1]));
      init.signal!.addEventListener('abort', () => {
        controller.error(init.signal!.reason);
        sawAbort();
      }, { once: true });
    },
  }))));
  const client = new AbortController();
  const response = await request('/hls/part.m4s', { signal: client.signal });
  await response.body!.getReader().read();
  client.abort();
  await aborted;
  expect((await request('/playback')).status).toBe(200);
});
