import express from 'express';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ publish: vi.fn(), audit: vi.fn(async () => {}) }));
vi.mock('../src/lib/prisma', () => ({ prisma: {
  machine: { findUnique: async () => ({ id: 'id', name: '1호기', modelName: 'SR-20J2B', serialNumber: 'SN1' }), findMany: async () => [] },
  commandLog: { create: async () => ({}) },
} }));
vi.mock('../src/lib/mqtt', () => ({ mqttService: mocks, TOPICS: { COMMAND_TO: () => 'mock' } }));
// 요청 헤더의 역할로 로그인한 것처럼 두고, requireRole은 실제처럼 역할을 검사한다.
vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: 'u-' + req.headers['x-role'], role: req.headers['x-role'] }; next(); },
  requireRole: (roles: string[]) => (req: any, res: any, next: any) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ success: false, error: { code: 'FORBIDDEN' } }),
}));
vi.mock('../src/routes/audit', () => ({ createAuditLog: mocks.audit }));

test('백업 다운로드는 관리자·본사 엔지니어만 받고 감사 로그를 남긴다', async () => {
  vi.stubEnv('DATA_DIR', await mkdtemp(path.join(os.tmpdir(), 'cnc-backup-perm-')));
  const { default: routes } = await import('../src/routes/backup');
  const server = express().use(express.json()).use('/backup', routes).listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const base = 'http://127.0.0.1:' + address.port + '/backup';
    const as = (role: string, init: RequestInit = {}) => ({ ...init, headers: { ...(init.headers as object), 'x-role': role } });

    expect((await fetch(base + '/MC-001', as('USER', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'PROGRAM' }) }))).status).toBe(403);
    const created = await fetch(base + '/MC-001', as('ADMIN', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'PROGRAM' }) }));
    const { data } = await created.json();
    const { params } = mocks.publish.mock.lastCall![1];
    const body = new FormData();
    body.set('file', new Blob([new Uint8Array([80, 75, 5, 6, ...Array(18).fill(0)])]), 'fixture.zip');
    expect((await fetch(base + '/' + data.id + '/upload', { method: 'POST', headers: { 'X-Backup-Upload-Token': params.uploadToken }, body })).status).toBe(200);

    mocks.audit.mockClear();
    for (const role of ['USER', 'OPERATOR', 'VIEWER']) {
      const denied = await fetch(base + '/download/' + data.id, as(role));
      expect(denied.status, role).toBe(403);
    }
    expect(mocks.audit).not.toHaveBeenCalled();
    for (const role of ['ADMIN', 'HQ_ENGINEER']) {
      const allowed = await fetch(base + '/download/' + data.id, as(role));
      expect(allowed.status, role).toBe(200);
    }
    expect(mocks.audit).toHaveBeenCalledTimes(2);
    expect(mocks.audit.mock.calls[0][0]).toMatchObject({ action: 'backup.download', targetId: 'MC-001', userRole: 'ADMIN',
      params: { backupId: data.id, type: 'PROGRAM', fileName: data.fileName } });
    // 목록은 누구나 볼 수 있다
    expect((await fetch(base + '/', as('USER'))).status).toBe(200);
  } finally {
    server.close();
    vi.unstubAllEnvs();
  }
});
