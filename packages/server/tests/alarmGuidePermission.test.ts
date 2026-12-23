import express from 'express';
import { expect, test, vi } from 'vitest';
import { writeGuideWorkbook } from '../src/lib/alarmGuides';

const mocks = vi.hoisted(() => ({
  audit: vi.fn(async () => {}),
  memoCreate: vi.fn(async () => ({ id: 'memo-1' })),
  memoUpdate: vi.fn(async () => ({})),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: {
  machine: { findUnique: async () => ({ id: 'm1', machineId: 'MC-001', templateId: 'T1', template: { name: 'SR-20J2B', seriesName: '31i-B', isActive: true } }) },
  template: { findFirst: async () => ({ id: 'T1', templateId: 'SR-20J2B_V1', name: 'SR-20J2B' }), findMany: async () => [] },
  alarmGuide: { findMany: async () => [], groupBy: async () => [] },
  alarmGuideMemo: {
    findMany: async () => [], create: mocks.memoCreate, update: mocks.memoUpdate,
    findFirst: async () => ({ id: 'memo-1', category: 'EX', alarmNo: 1002, text: '이전', createdById: 'u-ADMIN', machine: { machineId: 'MC-001' } }),
  },
} }));
// 요청 헤더의 역할로 로그인한 것처럼 두고, requireRole은 실제처럼 역할을 검사한다.
vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: req.headers['x-user'] ?? 'u-' + req.headers['x-role'], role: req.headers['x-role'], isRepresentative: req.headers['x-rep'] === '1' }; next(); },
  requireRole: (roles: string[]) => (req: any, res: any, next: any) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ success: false, error: { code: 'FORBIDDEN' } }),
}));
vi.mock('../src/routes/audit', () => ({ createAuditLog: mocks.audit }));

test('조치 보기는 누구나, 메모 작성은 관리자·본사 엔지니어, 수정은 본인, 삭제는 본인·대표 관리자·본사 엔지니어, 목록 관리는 본사 엔지니어만', async () => {
  const { default: routes } = await import('../src/routes/alarmGuides');
  const server = express().use(express.json()).use('/g', routes).listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const base = 'http://127.0.0.1:' + address.port + '/g';
    const as = (role: string, init: RequestInit = {}) => ({ ...init, headers: { 'Content-Type': 'application/json', ...(init.headers as object), 'x-role': role } });
    const memo = (role: string, text = '센서 청소 후 해결') => fetch(base + '/memos', as(role, { method: 'POST',
      body: JSON.stringify({ machineId: 'MC-001', alarmNo: 1002, category: 'EX', text }) }));

    const lookup = await fetch(base + '/lookup?machineId=MC-001&alarmNo=1002&category=EX', as('USER'));
    expect(lookup.status).toBe(200);
    expect((await lookup.json()).data).toMatchObject({ label: 'EX1002', guide: null, memos: [], canWriteMemo: false });

    expect((await memo('USER')).status).toBe(403);
    expect(mocks.memoCreate).not.toHaveBeenCalled();
    expect((await memo('ADMIN', '  ')).status).toBe(400);
    expect((await memo('ADMIN')).status).toBe(200);
    expect(mocks.memoCreate.mock.lastCall![0]).toMatchObject({ data: { templateDbId: 'T1', machineDbId: 'm1', category: 'EX', alarmNo: 1002,
      text: '센서 청소 후 해결', createdById: 'u-ADMIN' } });
    expect(mocks.audit.mock.lastCall![0]).toMatchObject({ action: 'alarmMemo.create', targetId: 'MC-001', params: { alarm: 'EX1002' } });

    expect((await fetch(base + '/memos/memo-1', as('USER', { method: 'PUT', body: JSON.stringify({ text: 'x' }) }))).status).toBe(403);
    const put = (role: string, headers: Record<string, string> = {}) =>
      fetch(base + '/memos/memo-1', as(role, { method: 'PUT', headers, body: JSON.stringify({ text: '고침' }) }));
    const del = (role: string, headers: Record<string, string> = {}) => fetch(base + '/memos/memo-1', as(role, { method: 'DELETE', headers }));
    // 수정: 작성자 본인만 (본사 엔지니어·대표 관리자도 남의 메모는 못 고친다)
    mocks.memoUpdate.mockClear();
    expect((await put('HQ_ENGINEER')).status).toBe(403);
    expect((await put('ADMIN', { 'x-user': 'u-other', 'x-rep': '1' })).status).toBe(403);
    expect(mocks.memoUpdate).not.toHaveBeenCalled();
    expect((await put('ADMIN')).status).toBe(200);
    expect(mocks.memoUpdate.mock.lastCall![0]).toMatchObject({ data: { text: '고침', updatedById: 'u-ADMIN' } });
    // 삭제: 본인, 대표 관리자, 본사 엔지니어 (일반 관리자는 남의 메모 못 지움)
    mocks.memoUpdate.mockClear();
    expect((await del('ADMIN', { 'x-user': 'u-other' })).status).toBe(403);
    expect(mocks.memoUpdate).not.toHaveBeenCalled();
    expect((await del('ADMIN', { 'x-user': 'u-other', 'x-rep': '1' })).status).toBe(200);
    expect((await del('HQ_ENGINEER')).status).toBe(200);
    expect((await del('ADMIN')).status).toBe(200);
    expect(mocks.memoUpdate.mock.lastCall![0]).toMatchObject({ data: { deletedById: 'u-ADMIN' } }); // 지우지 않고 숨김
    expect(mocks.audit.mock.lastCall![0]).toMatchObject({ action: 'alarmMemo.delete', params: { text: '이전' } });

    for (const role of ['USER', 'ADMIN']) {
      expect((await fetch(base + '/scopes', as(role))).status, role).toBe(403);
      expect((await fetch(base + '/form/template', as(role))).status, role).toBe(403);
    }
    expect((await fetch(base + '/form/common', as('HQ_ENGINEER'))).headers.get('content-type')).toContain('spreadsheetml');

    const body = new FormData();
    body.set('file', new Blob([await writeGuideWorkbook('template', [{ category: 'EX', alarmNo: 1002, nameOriginal: 'BAR FEEDER ALARM', nameKo: '',
      cause: '', operatorAction: '', maintenanceAction: '', resetMethod: '', severity: '', manualRef: '', note: '', controllers: '' }], 't')]), 'list.xlsx');
    expect((await fetch(base + '/T1/import', { method: 'POST', headers: { 'x-role': 'ADMIN' }, body })).status).toBe(403);
    const preview = await fetch(base + '/T1/import', { method: 'POST', headers: { 'x-role': 'HQ_ENGINEER' }, body });
    expect((await preview.json()).data).toMatchObject({ applied: false, errorCount: 0, summary: { total: 1, added: 1 } });
  } finally {
    server.close();
  }
});
