import { create } from 'zustand';
import { settingsApi, type ScreenTheme } from '../lib/api';

type ThemeState = {
  accountId?: string;
  theme: ScreenTheme;
  busy: boolean;
  error?: string;
  load: (accountId?: string) => Promise<void>;
  save: (theme: ScreenTheme) => Promise<void>;
};

let requestId = 0;

export const useScreenTheme = create<ThemeState>((set, get) => ({
  theme: 'current',
  busy: false,
  load: async (accountId) => {
    const request = ++requestId;
    set({ accountId, theme: 'current', error: undefined, busy: Boolean(accountId) });
    if (!accountId) return;
    try {
      const response = await settingsApi.getScreenTheme();
      if (!response.success || !response.data) throw new Error('Theme read failed');
      if (request === requestId) set({ theme: response.data.theme });
    } catch {
      if (request === requestId) set({ error: '화면 테마를 불러오지 못했습니다.' });
    } finally {
      if (request === requestId) set({ busy: false });
    }
  },
  save: async (theme) => {
    if (!get().accountId || get().busy) return;
    const request = ++requestId;
    set({ busy: true, error: undefined });
    try {
      const response = await settingsApi.setScreenTheme(theme);
      if (!response.success || !response.data) throw new Error('Theme write failed');
      if (request === requestId) set({ theme: response.data.theme });
    } catch {
      if (request === requestId) set({ error: '화면 테마를 저장하지 못했습니다.' });
    } finally {
      if (request === requestId) set({ busy: false });
    }
  },
}));
