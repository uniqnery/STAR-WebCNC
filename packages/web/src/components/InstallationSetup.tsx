import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

interface Setup {
  supported: boolean; localUrl: string; publicUrl: string | null; cncEnabled: boolean;
  externalEnabled: boolean; externalReady: boolean; externalPort: number; tailscaleReady: boolean;
  templates: number; machines: number; activeMachines: number; representative: number;
  report?: { stage: string; agentCount: number; cameraCount: number; agentError?: string; cameraError?: string };
}
export function InstallationSetup() {
  const [state, setState] = useState<Setup | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [port, setPort] = useState(443);
  async function load() {
    try { const response = await api.get<Setup>('/api/settings/installation'); if (response.success && response.data) { setState(response.data); setPort(response.data.externalPort || 443); } }
    catch { setMessage('서버 연결을 확인한 후 상태를 다시 확인하세요.'); }
  }
  useEffect(() => { void load(); }, []);
  async function save(changes: object) {
    setBusy(true); setMessage('');
    try {
      const response = await api.put('/api/settings/installation', changes);
      if (!response.success) setMessage(response.error?.message || '설정을 적용하지 못했습니다.');
      else { setState(previous => previous ? { ...previous, ...changes } : previous); setMessage('설정이 저장됐습니다. 서버 재연결 후 상태를 다시 확인하세요.'); }
    } catch { setMessage('설정 결과를 확인하지 못했습니다. 상태를 다시 확인하세요.'); }
    finally { setBusy(false); }
  }
  if (!state?.supported) return null;
  return <section className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">설치 후 초기 설정</h2>
    <ol className="mt-4 space-y-3 text-sm text-gray-700 dark:text-gray-200">
      <li><Link className="text-blue-500 hover:underline" to="/admin/templates">1. 본사 템플릿 불러오기·저장</Link> · {state.templates}개</li>
      <li><Link className="text-blue-500 hover:underline" to="/admin/machines">2. 설비·통신·인터록 설정</Link> · 활성 설비 {state.activeMachines}대 / 에이전트 {state.report?.agentCount || 0}개</li>
      <li>3. 아래 카메라 설정에서 등록·활성화 · 영상 서비스 {state.report?.cameraCount || 0}대</li>
      <li>4. 외부 접속 설정 후 다른 PC·모바일에서 로그인 확인</li>
      <li>5. 사용자 관리에서 대표관리자 지정 · {state.representative ? '지정됨' : '미지정'}</li>
      <li>6. Windows 자동 시작 활성화 후 재부팅 확인</li>
    </ol>
    <label className="mt-5 flex items-center gap-3 text-sm text-gray-900 dark:text-white">
      <input type="checkbox" checked={state.cncEnabled} disabled={busy} onChange={event => void save({ cncEnabled: event.target.checked })} />
      등록된 활성 설비의 에이전트 자동 기동
    </label>
    {state.report?.agentError && <p className="mt-2 break-words text-sm text-red-500">에이전트 확인 필요: {state.report.agentError}</p>}
    {state.report?.cameraError && <p className="mt-2 text-sm text-red-500">카메라 연결을 확인하세요.</p>}
    <div className="mt-5 border-t border-gray-300 dark:border-gray-600 pt-4 text-sm">
      <p className="text-gray-600 dark:text-gray-300">외부 접속은 서버 PC에 Tailscale 설치·로그인 후 활성화하세요. 기존 서비스가 사용 중인 외부 포트는 변경하지 않습니다.</p>
      <a className="inline-block mt-2 text-blue-500 hover:underline" href="https://tailscale.com/download/windows" target="_blank" rel="noreferrer">서버 PC용 Tailscale 설치 안내</a>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-gray-900 dark:text-white"><input type="checkbox" checked={state.externalEnabled} disabled={busy} onChange={event => void save({ externalEnabled: event.target.checked, externalPort: port })} />HTTPS 외부 접속</label>
        <select aria-label="외부 HTTPS 포트" value={port} disabled={busy || state.externalEnabled} onChange={event => setPort(Number(event.target.value))} className="rounded bg-gray-100 dark:bg-gray-700 p-2"><option value={443}>443</option><option value={8443}>8443</option></select>
      </div>
      {state.publicUrl && <a className="block mt-3 break-all text-blue-500" href={state.publicUrl} target="_blank" rel="noreferrer">{state.publicUrl}</a>}
      {state.externalEnabled && <p className="mt-2 text-gray-500">외부 경로 확인: {state.externalReady ? '완료' : '확인 필요'}</p>}
      <p className="mt-2 text-gray-500">Tailscale 로그인 확인: {state.tailscaleReady ? '완료' : '필요'}</p>
    </div>
    <p role="status" className="mt-3 text-sm text-gray-600 dark:text-gray-300">{message}</p>
    <button type="button" disabled={busy} onClick={() => void load()} className="mt-3 text-sm text-blue-500 hover:underline">초기 설정 상태 확인</button>
  </section>;
}
