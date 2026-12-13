import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../lib/api';
import type { RoleTestTarget } from '../lib/roleTestSession';
import { useAuthStore } from '../stores/authStore';
import { useMachineStore } from '../stores/machineStore';

const ROLE_NAMES: Record<RoleTestTarget, string> = { HQ_ENGINEER: '본사 엔지니어', REPRESENTATIVE_ADMIN: '대표 관리자', ADMIN: '일반 관리자', USER: '일반 작업자' };

export function RoleTestControl() {
  const { user, testRole, setTestRole, roleTestChanging: busy, setRoleTestChanging: setBusy } = useAuthStore();
  const [error, setError] = useState('');
  const navigate = useNavigate();
  if ((user?.actualRole ?? user?.role) !== 'HQ_ENGINEER') return null;
  const currentRole = testRole ?? 'HQ_ENGINEER';
  const change = async (role: RoleTestTarget) => {
    if (useAuthStore.getState().roleTestChanging || role === currentRole) return;
    setBusy(true); setError('');
    try {
      const response = await authApi.setTestRole(role);
      if (!response.success || !response.data) throw new Error(response.error?.message ?? '권한 전환 실패');
      for (const id of response.data.releasedMachines) useMachineStore.getState().releaseControlLock(id);
      useMachineStore.getState().destroyWebSocket();
      setTestRole(response.data.testRole ?? response.data.role);
      navigate('/');
      void useMachineStore.getState().fetchMachines();
    } catch (e) {
      setError(e instanceof Error ? e.message : '권한 전환 실패');
      void useMachineStore.getState().fetchMachines();
    }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-3 text-sm">
      <label className="block text-slate-300 mb-1" htmlFor="role-test-select">권한 테스트</label>
      <select id="role-test-select" value={currentRole} disabled={busy} onChange={e => void change(e.target.value as RoleTestTarget)}
        className="w-full bg-[#17345d] text-white border border-white/20 rounded px-2 py-2 disabled:opacity-50">
        {Object.entries(ROLE_NAMES).map(([role, name]) => <option key={role} value={role}>{name}</option>)}
      </select>
      <p className="text-xs text-slate-300 mt-1">현재 탭에 적용 · 조작과 데이터 수정은 실제 반영됩니다.</p>
      {busy && <span>권한 전환 중…</span>}
      {error && <p role="alert" className="text-red-500">{error}</p>}
    </div>
  );
}
