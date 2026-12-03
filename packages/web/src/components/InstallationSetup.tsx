import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

interface Setup {
  supported: boolean; localUrl?: string; publicUrl?: string | null; privateUrl?: string;
  connectionMode?: string; connectionAppliedMode?: string; connectionPhase?: string; connectionError?: string;
  connectionReady?: boolean; connectionRollbackAvailable?: boolean; cloudflareCamera?: string; cameraConnectionMode?: string;
  externalPort?: number; tailscaleReady?: boolean;
  cloudflareHostname?: string; cloudflareTokenSet?: boolean; cloudflareInstalled?: boolean; cloudflareConnected?: boolean;
  templates?: number; activeMachines?: number; representative?: number;
  report?: { agentCount: number; cameraCount: number; cameraError?: string; agentError?: string };
}
const names: Record<string, string> = {
  local: '외부 접속 안 함', 'tailscale-private': 'Tailscale 비공개 접속',
  'tailscale-public': 'Tailscale 공개 접속 (Funnel)', cloudflare: 'Cloudflare 접속',
  'legacy-public': '기존 Tailscale 공개 구성', 'legacy-cloudflare': '기존 Cloudflare·Tailscale 구성',
};
export function InstallationSetup() {
  const [state, setState] = useState<Setup | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [mode, setMode] = useState('local'), [port, setPort] = useState(443);
  const [hostname, setHostname] = useState(''), [token, setToken] = useState(''), [camera, setCamera] = useState('off');
  const [publicAccepted, setPublicAccepted] = useState(false);
  async function load(syncForm = false) {
    try {
      const result = await api.get<Setup>('/api/settings/installation');
      if (!result.success || !result.data) { setMessage(result.error?.message || '서버 설정 상태를 확인하지 못했습니다.'); return; }
      setState(result.data);
      if (syncForm) { setMode(result.data.connectionMode || 'local'); setPort(result.data.externalPort || 443); setHostname(result.data.cloudflareHostname || ''); setCamera(result.data.cloudflareCamera || 'off'); }
    } catch { setMessage('서버 연결을 확인한 후 다시 확인하세요.'); }
  }
  useEffect(() => { void load(true); const timer = setInterval(() => void load(), 5000); return () => clearInterval(timer); }, []);
  async function save(changes: object, restore = false) {
    if (!state?.supported) { setMessage('현재 서버에는 관리 기능이 연결되지 않아 설정을 적용할 수 없습니다.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = await api.put('/api/settings/installation', changes);
      if (!result.success) { setMessage(result.error?.message || '설정을 적용하지 못했습니다.'); return; }
      setToken(''); setMessage('설정을 접수했습니다. 적용 상태를 확인하세요. 접속이 끊기면 새 주소 또는 서버 PC의 로컬 주소를 사용하세요.'); await load(restore);
    } catch { setMessage('설정 결과를 확인하지 못했습니다. 서버 PC에서 적용 상태를 확인하세요.'); }
    finally { setBusy(false); }
  }
  if (!state) return <section className="rounded-lg bg-white dark:bg-gray-800 shadow p-6">
    <p role="status">{message || '서버 상태 확인 중…'}</p>
    <button type="button" className="mt-3 text-blue-500" onClick={() => void load(true)}>다시 확인</button>
  </section>;
  const canApply = state.supported;
  const currentUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const isPublic = mode === 'tailscale-public' || mode === 'cloudflare';
  const unsupported = !['local', 'tailscale-private', 'tailscale-public', 'cloudflare'].includes(mode);
  const box = 'mt-1 w-full rounded border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-3 py-2';
  return <div className="space-y-6">
    {!canApply && <div role="status" className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-4 text-sm text-gray-700 dark:text-gray-200">
      미리보기 · 현재 서버에 관리 기능이 연결되지 않았습니다. 항목을 선택해 확인할 수 있지만 저장·접속 경로 변경은 실행되지 않습니다.
    </div>}
    <section className="rounded-lg bg-white dark:bg-gray-800 shadow p-4 sm:p-6 text-gray-900 dark:text-white">
      <h2 className="text-lg font-semibold">접속 방식</h2>
      <p className="mt-2 text-sm text-gray-500 break-all">{canApply ? `서버 PC 접속: ${state.localUrl || '확인 필요'}` : `현재 웹앱 주소: ${currentUrl || '확인 중…'}`}</p>
      <fieldset disabled={busy} className="mt-4 space-y-4">
        <label className="block text-sm">사용할 접속 방식
          <select aria-label="접속 방식" value={mode} onChange={event => { setMode(event.target.value); setPublicAccepted(false); }} className={box}>
            {unsupported && <option value={mode}>{names[mode] || '기존 구성'} · 방식 선택 필요</option>}
            {['local', 'tailscale-private', 'tailscale-public', 'cloudflare'].map(value => <option key={value} value={value}>{names[value]}{value === 'tailscale-private' ? ' · 권장' : ''}</option>)}
          </select>
        </label>
        {mode === 'local' && <p className="text-sm text-gray-500">서버 PC에서 접속합니다. 이 설치본이 만든 외부 웹·카메라 중계 경로를 해제합니다.</p>}
        {mode.startsWith('tailscale-') && <>
          <p className="text-sm text-gray-500">{mode === 'tailscale-private' ? '서버와 접속 기기에 Tailscale 설치·로그인이 필요합니다. 직원별 승인과 웹·영상 포트 접근 권한은 Tailscale에서 설정하세요.' : '서버에 Tailscale 설치·로그인 및 Funnel 승인이 필요합니다. 접속 기기에는 설치하지 않아도 됩니다.'}</p>
          <label className="block text-sm">웹 HTTPS 포트<select aria-label="웹 HTTPS 포트" value={port} onChange={event => setPort(Number(event.target.value))} className={box}><option value={443}>443</option><option value={8443}>8443</option></select></label>
          <p className="text-sm text-gray-500">카메라 중계는 {mode === 'tailscale-private' ? 'Tailscale 비공개' : 'Tailscale 공개'} TCP 10000 포트를 사용합니다.</p>
        </>}
        {mode === 'cloudflare' && <>
          <label className="block text-sm">외부 접속 주소<input aria-label="외부 접속 주소" value={hostname} onChange={event => setHostname(event.target.value)} placeholder="cnc.example.com" autoComplete="off" className={box} /></label>
          <label className="block text-sm">터널 인증 토큰<input aria-label="터널 인증 토큰" type="password" value={token} onChange={event => setToken(event.target.value)} autoComplete="new-password" placeholder={state.cloudflareTokenSet ? '저장됨 · 변경할 때만 입력' : 'Cloudflare에서 발급받은 토큰'} className={box} /></label>
          <label className="block text-sm">카메라 연결<select aria-label="Cloudflare 카메라 연결" value={camera} onChange={event => setCamera(event.target.value)} className={box}><option value="off">웹앱 경로 사용 (HLS)</option><option value="public">Tailscale 공개 중계 사용 (WebRTC)</option></select></label>
          <p className="text-sm text-gray-500">WebRTC 중계에는 서버 Tailscale이 필요합니다. Cloudflare Access 추가 인증은 Cloudflare에서 별도로 구성해야 하며, 이 설정만으로 활성화되지 않습니다.</p>
        </>}
        {isPublic && <label className="flex items-start gap-2 text-sm text-amber-600 dark:text-amber-400"><input type="checkbox" checked={publicAccepted} onChange={event => setPublicAccepted(event.target.checked)} className="mt-1" />인터넷에 접속 주소가 공개됨을 확인했습니다.</label>}
        <button type="button" disabled={!canApply || unsupported || (isPublic && !publicAccepted)} className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50" onClick={() => {
          if (!window.confirm('접속 방식을 변경하면 현재 연결이 끊길 수 있습니다. 비공개 전환 전 접속 기기의 Tailscale 연결을 확인하세요. 계속하시겠습니까?')) return;
          void save({ connectionMode: mode, externalPort: port, cloudflareCamera: camera, ...(mode === 'cloudflare' ? { cloudflareHostname: hostname, ...(token.trim() ? { cloudflareToken: token.trim() } : {}) } : {}) });
        }}>{busy ? '설정 접수 중…' : '접속 방식 적용'}</button>
      </fieldset>
      <div className="mt-5 border-t border-gray-200 dark:border-gray-700 pt-4 space-y-2 text-sm">
        <p>선택된 방식: {canApply ? names[state.connectionMode || 'local'] || state.connectionMode : `${names[mode] || mode} · 미리보기`}</p>
        <p>적용된 방식: {canApply ? names[state.connectionAppliedMode || 'local'] || state.connectionAppliedMode : '관리 기능 연결 후 확인'}</p>
        <p role="status">{!canApply ? '미리보기에서 선택한 내용은 서버에 적용되지 않습니다.' : state.connectionReady ? '서버 경로 확인됨 · 실제 접속 기기에서 확인하세요.' : state.connectionPhase === 'failed' ? '전환 실패 · 기존 공개 경로가 남아 있을 수 있습니다.' : '경로 확인 필요 · 설정 접수와 연결 완료는 다릅니다.'}</p>
        {state.connectionError && <p role="alert" className="text-red-500 break-words">연결 확인 필요: {state.connectionError}</p>}
        <p>Tailscale 로그인: {!canApply ? '관리 기능 연결 후 확인' : state.tailscaleReady ? '확인됨' : '미확인'}</p>
        <p>카메라 중계: {!canApply ? '관리 기능 연결 후 확인' : state.cameraConnectionMode === 'private' ? 'Tailscale 비공개' : state.cameraConnectionMode === 'public' ? 'Tailscale 공개' : '웹앱 영상 경로'}</p>
        {canApply && state.publicUrl && <a className="block break-all text-blue-500" href={state.publicUrl} target="_blank" rel="noreferrer">{state.publicUrl}</a>}
        <div className="flex flex-wrap gap-4">
          <button type="button" disabled={busy} className="text-blue-500" onClick={() => void load()}>연결 상태 확인</button>
          {canApply && state.connectionRollbackAvailable && <button type="button" disabled={busy} className="text-amber-600" onClick={() => { if (window.confirm('이전 접속 설정으로 복구하시겠습니까? 이전 설정에 따라 공개 접속이 다시 활성화될 수 있습니다.')) void save({ connectionRollback: true }, true); }}>이전 접속 설정 복구</button>}
        </div>
      </div>
      {message && <p role="status" className="mt-4 text-sm break-words">{message}</p>}
    </section>
    <section className="rounded-lg bg-white dark:bg-gray-800 shadow p-4 sm:p-6 text-gray-900 dark:text-white">
      <h2 className="text-lg font-semibold">설치 후 초기 설정</h2>
      <ol className="mt-4 space-y-3 text-sm">
        <li><Link to="/admin/templates" className="text-blue-500">1. 본사 템플릿 불러오기</Link> · {state.templates ?? '—'}개</li>
        <li><Link to="/admin/machines" className="text-blue-500">2. 설비·통신·카메라 설정</Link> · 활성 설비 {state.activeMachines ?? '—'}대</li>
        <li><Link to="/settings" className="text-blue-500">3. 대표관리자·Windows 자동 시작 확인</Link></li>
      </ol>
      <p role="status" className="mt-5 text-sm">Agent 실행: {!canApply ? '관리 기능 연결 후 확인' : typeof state.report?.agentCount === 'number' ? `${state.report.agentCount}개 / 활성 설비 ${state.activeMachines ?? '—'}대` : '확인 중…'}</p>
      {state.report?.agentError && <p className="mt-2 text-sm text-red-500">에이전트 확인 필요: {state.report.agentError}</p>}
      {state.report?.cameraError && <p className="mt-2 text-sm text-red-500">카메라 연결을 확인하세요.</p>}
    </section>
  </div>;
}
