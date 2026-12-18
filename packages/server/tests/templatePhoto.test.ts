import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
const mock = vi.hoisted(() => {
  const folder = require('node:path').resolve('output', 'template-photo-' + require('node:crypto').randomUUID());
  process.env.DATA_DIR = folder;
  return { folder, account: vi.fn(), template: vi.fn(), audit: vi.fn() };
});
vi.mock('../src/lib/prisma', () => ({ prisma: { user: { findUnique: mock.account }, template: { findFirst: mock.template }, auditLog: { create: mock.audit } } }));
vi.mock('../src/lib/mqtt', () => ({ mqttService: { publish: vi.fn() }, TOPICS: {} }));
vi.mock('../src/lib/websocket', () => ({ wsService: {} }));
vi.mock('../src/lib/templatePersistence', () => ({ assertTemplateCodeAvailable: vi.fn(), persistTemplateUpdate: vi.fn(), recoverTemplateFileOperations: vi.fn() }));
vi.mock('../src/lib/templateAgentIdentity', () => ({ assertAgentsSupportTemplateRename: vi.fn() }));
import router, { photoExtension } from '../src/routes/templates';
import { generateAccessToken } from '../src/auth/jwt';

const uuid = '10000000-0000-4000-8000-000000000001';
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
let server: Server, base: string;
function send(method: 'POST' | 'DELETE', body?: Buffer, role: 'USER' | 'ADMIN' | 'HQ_ENGINEER' = 'HQ_ENGINEER', name = 'photo.png') {
  mock.account.mockResolvedValue({ id: 'test-user', username: 'test', role, isActive: true, isApproved: true, authVersion: 0 });
  const form = new FormData();
  if (body) form.append('photo', new Blob([body]), name);
  return fetch(`${base}/${uuid}/photo`, { method, headers: { Authorization: 'Bearer ' + generateAccessToken({ userId: 'test-user', username: 'test', role }) }, body: method === 'POST' ? form : undefined });
}
const files = async () => (await fs.readdir(path.join(mock.folder, 'template-photos')).catch(() => [])).sort();
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use('/templates', router);
  server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/templates`;
});
afterAll(async () => {
  server.closeIdleConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  if (!mock.folder.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe fixture path');
  await fs.rm(mock.folder, { recursive: true, force: true });
});
beforeEach(async () => {
  vi.clearAllMocks(); await fs.rm(mock.folder, { recursive: true, force: true });
  mock.template.mockResolvedValue({ id: uuid, templateId: 'TEST_TEMPLATE' }); mock.audit.mockResolvedValue({});
});

it('detects image types from bytes, not names', () => {
  expect(photoExtension(png)).toBe('png'); expect(photoExtension(jpg)).toBe('jpg');
  expect(photoExtension(Buffer.from('RIFF0000WEBPVP8 '))).toBe('webp');
  expect(photoExtension(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
});
it.each(['USER', 'ADMIN'] as const)('blocks %s from changing photos', async role => {
  expect((await send('POST', png, role)).status).toBe(403);
  expect((await send('DELETE', undefined, role)).status).toBe(403);
  expect(await files()).toEqual([]);
});
it('rejects a non-image even when it is named like one', async () => {
  const response = await send('POST', Buffer.from('<html>not a photo</html>'), 'HQ_ENGINEER', 'fake.png');
  expect(response.status).toBe(400); expect((await response.json()).error.code).toBe('INVALID_PHOTO');
  expect(await files()).toEqual([]);
});
it('rejects photos over 10MB', async () => {
  const response = await send('POST', Buffer.concat([png, Buffer.alloc(10 * 1024 * 1024)]));
  expect(response.status).toBe(400); expect((await response.json()).error.message).toContain('10MB');
});
it('stores one photo per template, serves it publicly and deletes it', async () => {
  const first = await send('POST', png);
  expect(first.status).toBe(200);
  expect((await first.json()).data.photoUrl).toMatch(new RegExp(`^/api/templates/${uuid}/photo\\?v=\\d+$`));
  expect(await files()).toEqual([`${uuid}.png`]);
  expect((await send('POST', jpg)).status).toBe(200);
  expect(await files()).toEqual([`${uuid}.jpg`]);
  const shown = await fetch(`${base}/${uuid}/photo`);
  expect(shown.status).toBe(200); expect(shown.headers.get('content-type')).toBe('image/jpeg');
  expect(Buffer.from(await shown.arrayBuffer()).equals(jpg)).toBe(true);
  expect(mock.audit).toHaveBeenCalledTimes(2);
  expect((await send('DELETE')).status).toBe(200);
  expect(await files()).toEqual([]);
  expect((await fetch(`${base}/${uuid}/photo`)).status).toBe(404);
});
it('returns 404 for an unknown template without writing', async () => {
  mock.template.mockResolvedValue(null);
  expect((await send('POST', png)).status).toBe(404);
  expect(await files()).toEqual([]);
});
