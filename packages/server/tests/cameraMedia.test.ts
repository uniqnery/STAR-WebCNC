import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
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
  mock.mode = 'hls'; const body = await (await request('/playback')).json(); expect(body.data).toEqual({ mode: 'hls', iceServers: [], relayOnly: false });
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
it('rejects disabled cameras and unsafe HLS asset paths', async () => {
  expect((await request('/hls/private.env')).status).toBe(404);
  mock.settings.mockResolvedValue({ value: '[]' }); expect((await request('/playback')).status).toBe(404);
});
