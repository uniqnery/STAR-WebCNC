import express from 'express';
import { expect, it, vi } from 'vitest';

type Row = {
  endpoint: string; p256dh: string; auth: string; userId: string | null;
  allMachines: boolean; machineIds: string[]; quietEnabled: boolean; quietStart: string; quietEnd: string;
  user?: { isActive: boolean; deletedAt: Date | null } | null;
};
const store = vi.hoisted(() => ({ rows: new Map<string, Row>(), userId: 'user-a', sent: [] as string[] }));
const defaults = { allMachines: true, machineIds: [], quietEnabled: false, quietStart: '22:00', quietEnd: '07:00' };

vi.mock('../src/lib/prisma', () => ({ prisma: { pushSubscription: {
  findUnique: async ({ where }: any) => store.rows.get(where.endpoint) ?? null,
  findMany: async () => [...store.rows.values()],
  create: async ({ data }: any) => { const row = { ...defaults, ...data }; store.rows.set(data.endpoint, row); return row; },
  update: async ({ where, data }: any) => { const row = { ...store.rows.get(where.endpoint)!, ...data }; store.rows.set(where.endpoint, row); return row; },
  delete: async ({ where }: any) => { store.rows.delete(where.endpoint); },
  deleteMany: async ({ where }: any) => {
    const row = store.rows.get(where.endpoint);
    if (row && where.OR.some((c: any) => c.userId === row.userId)) store.rows.delete(where.endpoint);
  },
} } }));
vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: store.userId, role: 'USER' }; next(); },
}));
vi.mock('../src/config', () => ({ config: { vapid: { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:noreply@example.com' } } }));
vi.mock('web-push', () => ({ default: {
  setVapidDetails: () => {},
  sendNotification: async (sub: { endpoint: string }) => { store.sent.push(sub.endpoint); return { statusCode: 201 }; },
} }));

const at = (hh: number, mm = 0) => new Date(2026, 11, 22, hh, mm);

it('treats quiet hours across midnight and within a day', async () => {
  const { isQuietTime } = await import('../src/lib/pushService');
  const night = { quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' };
  expect(isQuietTime(night, at(23, 30))).toBe(true);
  expect(isQuietTime(night, at(3))).toBe(true);
  expect(isQuietTime(night, at(7))).toBe(false);
  expect(isQuietTime(night, at(21, 59))).toBe(false);
  const lunch = { quietEnabled: true, quietStart: '12:00', quietEnd: '13:00' };
  expect(isQuietTime(lunch, at(12, 30))).toBe(true);
  expect(isQuietTime(lunch, at(13))).toBe(false);
  expect(isQuietTime({ ...night, quietEnabled: false }, at(23))).toBe(false);
  expect(isQuietTime({ quietEnabled: true, quietStart: '09:00', quietEnd: '09:00' }, at(9))).toBe(false);
});

it('sends an alarm only to devices that chose the machine and are not in quiet hours', async () => {
  const { pushService } = await import('../src/lib/pushService');
  store.rows.clear(); store.sent = [];
  const base = { p256dh: 'k', auth: 'a', userId: 'user-a', user: { isActive: true, deletedAt: null } };
  store.rows.set('https://push/all', { endpoint: 'https://push/all', ...base, ...defaults });
  store.rows.set('https://push/mc3', { endpoint: 'https://push/mc3', ...base, ...defaults, allMachines: false, machineIds: ['MC-003'] });
  store.rows.set('https://push/quiet', { endpoint: 'https://push/quiet', ...base, ...defaults, quietEnabled: true, quietStart: '00:00', quietEnd: '23:59' });
  store.rows.set('https://push/deleted', { endpoint: 'https://push/deleted', ...base, ...defaults, user: { isActive: true, deletedAt: new Date() } });
  store.rows.set('https://push/legacy', { endpoint: 'https://push/legacy', ...base, ...defaults, userId: null, user: null });
  vi.useFakeTimers(); vi.setSystemTime(at(12, 0));
  try { await pushService.sendAlarmNotification('MC-001', '1호기', { alarmNo: 1000, alarmMsg: 'TEST' }); } finally { vi.useRealTimers(); }
  expect(store.sent.sort()).toEqual(['https://push/all', 'https://push/legacy']);
});

it('keeps each device setting to the account that turned it on', async () => {
  const { default: routes } = await import('../src/routes/notifications');
  store.rows.clear(); store.sent = [];
  const server = express().use(express.json()).use('/n', routes).listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const call = (method: string, path: string, body: unknown) => fetch(`http://127.0.0.1:${address.port}/n${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const endpoint = 'https://web.push.example/device-1';
    expect((await call('POST', '/subscribe', { subscription: { endpoint, keys: { p256dh: 'k', auth: 'a' } } })).status).toBe(200);
    expect(store.rows.get(endpoint)?.userId).toBe('user-a');

    const save = { endpoint, allMachines: false, machineIds: ['MC-001', 'MC-001', 'MC-003'], quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' };
    const saved = await (await call('PUT', '/device', save)).json();
    expect(saved.data).toEqual({ allMachines: false, machineIds: ['MC-001', 'MC-003'], quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' });
    expect((await call('PUT', '/device', { ...save, quietStart: '25:00' })).status).toBe(400);
    expect((await call('PUT', '/device', { ...save, machineIds: [] })).status).toBe(400);
    expect((await call('POST', '/device/test', { endpoint })).status).toBe(200);
    expect(store.sent).toEqual([endpoint]);

    store.userId = 'user-b';
    expect((await call('POST', '/device', { endpoint })).status).toBe(404);
    expect((await call('PUT', '/device', save)).status).toBe(404);
    await call('POST', '/unsubscribe', { endpoint });
    expect(store.rows.has(endpoint)).toBe(true);
    // 다른 계정이 같은 기기에서 다시 켜면 그 계정 기기가 되고 설정은 기본값으로 돌아간다.
    await call('POST', '/subscribe', { subscription: { endpoint, keys: { p256dh: 'k2', auth: 'a2' } } });
    expect(store.rows.get(endpoint)).toMatchObject({ userId: 'user-b', allMachines: true, quietEnabled: false });

    // 계정 없이 남은 예전 구독은 설정 화면을 연 계정으로 연결된다.
    store.rows.set('https://legacy/1', { endpoint: 'https://legacy/1', p256dh: 'k', auth: 'a', userId: null, ...defaults });
    expect((await call('POST', '/device', { endpoint: 'https://legacy/1' })).status).toBe(200);
    expect(store.rows.get('https://legacy/1')?.userId).toBe('user-b');
  } finally {
    store.userId = 'user-a';
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
