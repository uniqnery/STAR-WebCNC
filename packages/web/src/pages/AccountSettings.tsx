import { ProfileSettings } from '../components/ProfileSettings';
import { PasswordChange } from '../components/PasswordChange';

export function AccountSettings() {
  return <div className="p-6 max-w-4xl">
    <h1 className="mb-6 text-2xl font-bold text-gray-900 dark:text-white">계정 설정</h1>
    <ProfileSettings />
    <PasswordChange />
  </div>;
}
