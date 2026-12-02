import { useAuthStore } from '../stores/authStore';

export type RefreshResult = { status: 'ok'; accessToken: string; rememberMe: boolean }
  | { status: 'invalid'; code: string } | { status: 'unavailable' } | { status: 'superseded' };
let pending: { mode: 'renew' | 'restore'; promise: Promise<RefreshResult> } | null = null;
const base = import.meta.env.VITE_API_URL || '';
export function sessionRestoreBlocked() {
  try { return localStorage.getItem('auth-restore-disabled') === '1'; } catch { return false; }
}

export async function refreshSession(mode: 'renew' | 'restore' = 'renew'): Promise<RefreshResult> {
  if (mode === 'restore' && sessionRestoreBlocked()) return { status: 'invalid', code: 'AUTO_LOGIN_DISABLED' };
  if (pending) {
    const existing = pending, result = await existing.promise;
    if (mode === 'renew' && existing.mode === 'restore' && result.status === 'invalid' && result.code === 'AUTO_LOGIN_DISABLED') return refreshSession('renew');
    if (mode === 'restore' && result.status === 'ok' && !result.rememberMe) return { status: 'invalid', code: 'AUTO_LOGIN_DISABLED' };
    return result;
  }
  const epoch = useAuthStore.getState().authEpoch;
  const promise = (async (): Promise<RefreshResult> => {
    try {
      const response = await fetch(`${base}/api/auth/refresh`, { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mode === 'restore' ? { restoreSession: true } : {}), signal: AbortSignal.timeout(10000) });
      if (useAuthStore.getState().authEpoch !== epoch) return { status: 'superseded' };
      const result = await response.json();
      if (useAuthStore.getState().authEpoch !== epoch) return { status: 'superseded' };
      if (response.ok && result.success && typeof result.data?.accessToken === 'string') {
        const rememberMe = result.data.rememberMe !== false;
        if (mode === 'restore' && !rememberMe) return { status: 'invalid', code: 'AUTO_LOGIN_DISABLED' };
        if (mode === 'renew' && useAuthStore.getState().isAuthenticated) useAuthStore.getState().setAccessToken(result.data.accessToken);
        return { status: 'ok', accessToken: result.data.accessToken, rememberMe };
      }
      if (response.status === 401 || (response.status === 403 && result.error?.code === 'ACCOUNT_DISABLED'))
        return { status: 'invalid', code: result.error?.code || 'INVALID_REFRESH_TOKEN' };
      return { status: 'unavailable' };
    } catch { return useAuthStore.getState().authEpoch === epoch ? { status: 'unavailable' } : { status: 'superseded' }; }
  })();
  pending = { mode, promise };
  try { return await promise; } finally { if (pending?.promise === promise) pending = null; }
}
