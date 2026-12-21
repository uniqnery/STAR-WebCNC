import { Navigate } from 'react-router-dom';
import { InstallationSetup } from '../components/InstallationSetup';
import { useAuthStore } from '../stores/authStore';

export function InstallationSettings() {
  const role = useAuthStore(state => state.user?.role);
  if (role !== 'HQ_ENGINEER') return <Navigate to="/settings" replace />;
  return <div className="p-6 max-w-4xl max-lg:portrait:p-3">
    <h1 className="mb-6 text-2xl font-bold text-gray-900 dark:text-white">서버 설정</h1>
    <InstallationSetup />
  </div>;
}
