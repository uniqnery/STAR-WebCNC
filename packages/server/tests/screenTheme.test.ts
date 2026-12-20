import express from 'express';
import { expect, test, vi } from 'vitest';

const values = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../src/lib/prisma', () => ({
  prisma: { globalSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      values.has(where.key) ? { value: values.get(where.key) } : null,
    upsert: async ({ where, update }: { where: { key: string }; update: { value: unknown } }) =>
      values.set(where.key, update.value),
  } },
}));
vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: any, res: any, next: any) => {
    const id = req.get('X-Test-Account');
    if (!id) return res.sendStatus(401);
    req.user = { id, username: id, role: 'USER' };
    next();
  },
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../src/routes/installation', () => ({ default: express.Router() }));

test('only the current authenticated account can update its theme', async () => {
  const { default: routes } = await import('../src/routes/settings');
  const server = express().use(express.json()).use(routes).listen(0, '127.0.0.1');
  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing server address');
    const url = `http://127.0.0.1:${address.port}/screen-theme`;
    const read = async (account: string) => {
      const response = await fetch(url, { headers: { 'X-Test-Account': account } });
      expect(response.status).toBe(200);
      return (await response.json()).data.theme;
    };
    const write = (theme: string) => fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Test-Account': 'account-a' },
      body: JSON.stringify({ theme, userId: 'account-b' }),
    });
    expect((await fetch(url)).status).toBe(401);
    expect(await read('account-a')).toBe('dark');
    expect((await write('dark')).status).toBe(200);
    expect(await read('account-a')).toBe('dark');
    expect(await read('account-b')).toBe('dark');
    expect((await write('invalid')).status).toBe(400);
    expect(await read('account-a')).toBe('dark');
    expect((await write('current')).status).toBe(200);
    expect(await read('account-a')).toBe('current');
    expect(await read('account-b')).toBe('dark');
    expect((await write('violet')).status).toBe(200);
    expect(await read('account-a')).toBe('violet');
    expect(await read('account-b')).toBe('dark');
    expect(values.has('account.screenTheme.account-b')).toBe(false);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
