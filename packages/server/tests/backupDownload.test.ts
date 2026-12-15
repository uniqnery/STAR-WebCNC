import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: {
  machine: { findUnique: async () => ({ id: 'id', name: '2호기', modelName: 'SR-20J2B', serialNumber: 'SN123' }) },
  commandLog: { create: async () => ({}) },
} }));
vi.mock('../src/lib/mqtt', () => ({ mqttService: mocks, TOPICS: { COMMAND_TO: () => 'mock' } }));
vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: 'mock', role: 'ADMIN' }; next(); },
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../src/routes/audit', () => ({ createAuditLog: async () => {} }));

test('creates a named backup, authenticates Agent upload and downloads a partial result', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cnc-backup-'));
  vi.stubEnv('DATA_DIR', dir);
  const { default: routes } = await import('../src/routes/backup');
  const server = express().use(express.json()).use('/backup', routes).listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const base = 'http://127.0.0.1:' + address.port + '/backup';
    const created = await fetch(base + '/MC-002', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'FULL' }),
    });
    expect(created.status).toBe(200);
    const { data } = await created.json();
    expect(data.fileName).toMatch(/^MC-002_2호기_SR-20J2B_SN123_전체백업_\d{4}-\d{2}-\d{2}_\d{6}\.zip$/);
    const { params } = mocks.publish.mock.calls[0][1];
    expect(data.uploadToken).toBeUndefined();
    const uploadUrl = base + '/' + data.id + '/upload';
    expect((await fetch(uploadUrl, { method: 'POST' })).status).toBe(403);
    const payload = new Uint8Array([80, 75, 5, 6, ...Array(18).fill(0)]);
    const body = new FormData();
    body.set('partial', 'true');
    body.set('file', new Blob([payload]), 'fixture.zip');
    expect((await fetch(uploadUrl, {
      method: 'POST', headers: { 'X-Backup-Upload-Token': params.uploadToken }, body,
    })).status).toBe(200);
    const { data: result } = await (await fetch(base + '/status/' + data.id)).json();
    expect(result.status).toBe('PARTIAL');
    const download = await fetch(base + '/download/' + data.id);
    expect(download.status).toBe(200);
    const disposition = download.headers.get('content-disposition') ?? '';
    expect(decodeURIComponent(disposition)).toContain(data.fileName);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(payload);
    const maintenance = await fetch(base + '/MC-002', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'SRAM' }),
    });
    expect(maintenance.status).toBe(200);
    const { data: sram } = await maintenance.json();
    expect(sram.fileName).toContain('SRAM_정비백업');
    expect(mocks.publish.mock.lastCall?.[1]).toMatchObject({
      command: 'CREATE_BACKUP', correlationId: sram.id, params: { type: 'SRAM', fileName: sram.fileName },
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
