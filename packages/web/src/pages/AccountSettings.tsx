import { ProfileSettings } from '../components/ProfileSettings';
import { PasswordChange } from '../components/PasswordChange';
import { useScreenTheme } from '../stores/screenThemeStore';
import type { ScreenTheme } from '../lib/api';

export function AccountSettings() {
  const { theme, busy, error, save } = useScreenTheme();
  return <div className="p-6 max-w-4xl max-lg:portrait:p-3">
    <h1 className="mb-6 text-2xl font-bold text-gray-900 dark:text-white">계정 설정</h1>
    <section className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
      <h2 className="mb-3 text-lg font-semibold text-gray-900 dark:text-white">화면 테마</h2>
      <select aria-label="화면 테마" value={theme} disabled={busy}
        className="w-full max-w-xs rounded border border-gray-300 bg-white p-2 text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
        onChange={(event) => void save(event.target.value as ScreenTheme)}>
        <option value="current">라이트 모드</option>
        <option value="dark">다크 모드</option>
        <option value="violet">바이올렛 모드</option>
      </select>
      {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{error}</p>}
    </section>
    <ProfileSettings />
    <PasswordChange />
  </div>;
}
