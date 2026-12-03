import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const mock = vi.hoisted(() => ({ account: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: { user: { findUnique: mock.account } } }));
import router from '../src/routes/installation';
import { generateAccessToken } from '../src/auth/jwt';
let server: Server, base: string;
const account = { id: 'installation-check', username: 'test', role: 'HQ_ENGINEER' as const, authVersion: 0, isActive: true, isApproved: true };
beforeAll(async () => { vi.stubEnv('INSTALLATION_ROOT', ''); const app = express(); app.use(express.json(), router); server = createServer(app); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.closeIdleConnections(); await new Promise<void>(r => server.close(() => r())); vi.unstubAllEnvs(); });
beforeEach(() => { mock.account.mockResolvedValue(account); });
const headers = () => ({ Authorization: `Bearer ${generateAccessToken({ userId: account.id, username: account.username, role: account.role })}`, 'Content-Type': 'application/json' });
it('requires login and keeps company admin/user roles out of HQ installation settings', async () => {
  expect((await fetch(base)).status).toBe(401);
  for (const role of ['USER', 'ADMIN']) { mock.account.mockResolvedValue({ ...account, role }); expect((await fetch(base, { headers: headers() })).status).toBe(403); }
});
it('reports unavailable runtime capability in a development checkout and rejects arbitrary settings', async () => {
  expect((await (await fetch(base, { headers: headers() })).json()).data.supported).toBe(false);
  expect((await fetch(base, { method: 'PUT', headers: headers(), body: JSON.stringify({ command: 'reset' }) })).status).toBe(400);
  expect((await fetch(base, { method: 'PUT', headers: headers(), body: JSON.stringify({ externalEnabled: true, externalPort: 3000 }) })).status).toBe(400);
  expect((await fetch(base, { method: 'PUT', headers: headers(), body: JSON.stringify({ cncEnabled: true }) })).status).toBe(400);
});
it('blocks real network changes when the development server has no installation manager', async () => {
  const response = await fetch(base, { method: 'PUT', headers: headers(), body: JSON.stringify({ connectionMode: 'local', externalPort: 443, cloudflareCamera: 'off' }) });
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe('PACKAGED_INSTALLATION_REQUIRED');
});
it.each([true, false])('rejects the removed Agent switch (%s) before invoking the installer runtime', async cncEnabled => {
  const response = await fetch(base, { method: 'PUT', headers: headers(), body: JSON.stringify({ cncEnabled }) });
  expect(response.status).toBe(400);
  expect((await response.json()).error.code).toBe('AGENT_AUTOSTART_IS_AUTOMATIC');
});
