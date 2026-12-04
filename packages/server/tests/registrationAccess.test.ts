import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INITIAL_OPERATOR_CODE } from '../src/auth/companyRegistration';
const state = vi.hoisted(() => ({ actor: {} as any, row: vi.fn(), upsert: vi.fn(), audit: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: { globalSetting: { findUnique: state.row }, $transaction: async (fn: any) => fn({ globalSetting: { upsert: state.upsert }, auditLog: { create: state.audit } }) } }));
vi.mock('../src/middleware/auth', () => ({ authenticate: (req: any, _res: any, next: any) => { req.user = state.actor; next(); }, requireRole: (roles: string[]) => (req: any, res: any, next: any) => roles.includes(req.user.role) ? next() : res.status(403).json({ success: false }) }));
import settings from '../src/routes/settings';
let server: Server, base: string;
beforeAll(async () => { const app = express(); app.use(express.json()); app.use('/api/settings', settings); server = createServer(app); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.closeIdleConnections(); await new Promise<void>(r => server.close(() => r())); });
beforeEach(() => { vi.clearAllMocks(); state.actor = { id: 'representative', role: 'ADMIN', username: 'owner', isRepresentative: true }; state.row.mockResolvedValue({ value: INITIAL_OPERATOR_CODE }); });
const read = () => fetch(base + '/api/settings/registration-codes');
const write = (code: string) => fetch(base + '/api/settings/registration-codes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operatorCode: code }) });
it.each([
  { role: 'USER', isRepresentative: false }, { role: 'ADMIN', isRepresentative: false },
  { role: 'HQ_ENGINEER', isRepresentative: false }, { role: 'ADMIN', isRepresentative: true, actualRole: 'HQ_ENGINEER' },
])('rejects company-code reads/writes for %j', async actor => {
  state.actor = actor; expect((await read()).status).toBe(403); expect((await write('must-not-change')).status).toBe(403);
  expect(state.row).not.toHaveBeenCalled(); expect(state.upsert).not.toHaveBeenCalled();
});
it('shows the current code and initial-code reminder only to the representative', async () => {
  const response = await read(); expect(response.status).toBe(200);
  expect((await response.json()).data).toEqual({ operatorCode: INITIAL_OPERATOR_CODE, initialCodeInUse: true });
});
it('updates the code with an audit record that excludes old/new code values', async () => {
  const response = await write('private-company-invite'); expect(response.status).toBe(200);
  expect((await response.json()).data.initialCodeInUse).toBe(false);
  expect(state.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: 'private-company-invite', updatedBy: 'owner' } }));
  expect(state.audit).toHaveBeenCalledOnce(); expect(JSON.stringify(state.audit.mock.calls)).not.toContain('private-company-invite');
});
