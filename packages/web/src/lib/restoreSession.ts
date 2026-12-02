import { useAuthStore, type User } from '../stores/authStore';
import { refreshSession } from './refreshSession';
export class SessionRestoreUnavailable extends Error {}

let pending: Promise<{ user: User; accessToken: string } | null> | null = null;

// StrictMode and concurrent mounts must not rotate one refresh token twice.
export function restorePersistentSession() {
  if (pending) return pending;
  pending = (async () => {
    try {
      const result = await refreshSession('restore');
      if (result.status === 'unavailable') throw new SessionRestoreUnavailable();
      if (result.status !== 'ok') return null;
      const token = result.accessToken;
      const epoch = useAuthStore.getState().authEpoch;
      const me = await fetch((import.meta.env.VITE_API_URL || '') + '/api/auth/me', { credentials: 'include', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
      if (useAuthStore.getState().authEpoch !== epoch) return null;
      if (!me.ok) { if (me.status >= 500 || me.status === 429) throw new SessionRestoreUnavailable(); return null; }
      const account = await me.json();
      return account.success && account.data ? { user: account.data as User, accessToken: token as string } : null;
    } catch { throw new SessionRestoreUnavailable(); }
  })().finally(() => { pending = null; });
  return pending;
}
