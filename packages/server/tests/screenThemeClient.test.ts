import { expect, test, vi } from 'vitest';

const api = vi.hoisted(() => ({ getScreenTheme: vi.fn(), setScreenTheme: vi.fn() }));
vi.mock('../../web/src/lib/api', () => ({ settingsApi: api }));
import { useScreenTheme } from '../../web/src/stores/screenThemeStore';

test('stale account theme responses do not change the next account or signed-out defaults', async () => {
  let finish: (value: unknown) => void = () => {};
  api.getScreenTheme.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  api.getScreenTheme.mockResolvedValueOnce({ success: true, data: { theme: 'current' } });
  const a = useScreenTheme.getState().load('a');
  await useScreenTheme.getState().load('b');
  finish({ success: true, data: { theme: 'dark' } });
  await a;
  expect(useScreenTheme.getState()).toMatchObject({ accountId: 'b', theme: 'current', busy: false });

  api.setScreenTheme.mockResolvedValueOnce({ success: true, data: { theme: 'dark' } });
  await useScreenTheme.getState().save('dark');
  expect(useScreenTheme.getState().theme).toBe('dark');
  await useScreenTheme.getState().load();
  expect(useScreenTheme.getState()).toMatchObject({ accountId: undefined, theme: 'current', busy: false });
});
