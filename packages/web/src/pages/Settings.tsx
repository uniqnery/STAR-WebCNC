// Settings Page - 시스템 설정

import { useState, useCallback, useEffect } from 'react';
import { canManageUsers, useAuthStore } from '../stores/authStore';
import { CONTROL_LOCK_DURATION_OPTIONS } from '../stores/machineStore';
import { diagnosticsApi, DiagnosticsData, AgentDiagStatus, settingsApi, notificationApi } from '../lib/api';
import type { WindowsStartupStatus } from '../lib/api';
import { useFeatureStore } from '../stores/featureStore';
import { UserManagement } from '../components/UserManagement';

export function Settings() {
  const user = useAuthStore((state) => state.user);
  const [controlLockDuration, setControlLockDuration] = useState<number | null>(null);
  const [durationBusy, setDurationBusy] = useState(false);
  const [durationError, setDurationError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadDuration = async () => {
      try {
        const response = await settingsApi.getControlLockDuration();
        if (!response.success || !response.data) throw new Error(response.error?.message ?? '제어권 유지 시간 조회 실패');
        if (active) {
          setControlLockDuration(response.data.minutes);
          setDurationError(null);
        }
      } catch {
        if (active) setDurationError('제어권 유지 시간을 확인하지 못했습니다.');
      }
    };
    void loadDuration();
    return () => { active = false; };
  }, []);

  const saveControlLockDuration = async (minutes: number) => {
    setDurationBusy(true);
    setDurationError(null);
    try {
      const response = await settingsApi.setControlLockDuration(minutes);
      if (!response.success || !response.data) throw new Error(response.error?.message ?? '제어권 유지 시간 저장 실패');
      setControlLockDuration(response.data.minutes);
    } catch (error) {
      setDurationError(error instanceof Error ? error.message : '제어권 유지 시간 저장 실패');
    } finally {
      setDurationBusy(false);
    }
  };

  const isAdmin = user?.role === 'ADMIN' || user?.role === 'HQ_ENGINEER';
  const { mesEnabled, setMesEnabled } = useFeatureStore();
  const [mesBusy, setMesBusy] = useState(false);
  const [mesError, setMesError] = useState('');
  const [startup, setStartup] = useState<WindowsStartupStatus | null>(null);
  const [startupBusy, setStartupBusy] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);

  const loadStartup = useCallback(async () => {
    setStartupBusy(true);
    setStartupError(null);
    try {
      const response = await settingsApi.getWindowsStartup();
      if (response.success && response.data) setStartup(response.data);
      else {
        setStartup(null);
        setStartupError(response.error?.message ?? '자동 시작 상태를 확인하지 못했습니다.');
      }
    } catch {
      setStartup(null);
      setStartupError('서버 PC의 자동 시작 상태를 확인하지 못했습니다.');
    } finally {
      setStartupBusy(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void loadStartup();
  }, [isAdmin, loadStartup]);

  const changeStartup = async (enabled: boolean) => {
    setStartupBusy(true);
    setStartupError(null);
    try {
      const response = await settingsApi.setWindowsStartup(enabled);
      if (response.success && response.data) setStartup(response.data);
      else setStartupError(response.error?.message ?? '자동 시작 설정을 저장하지 못했습니다.');
    } catch {
      setStartupError('자동 시작 설정을 저장하지 못했습니다.');
    } finally {
      setStartupBusy(false);
    }
  };

  return (
    <div className="p-6 max-w-4xl max-lg:portrait:p-3">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">시스템 설정</h1>
        <p className="text-gray-500">제어권 타이머 및 시스템 옵션 관리</p>
      </div>

      {isAdmin && (
        <section className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
          <label className="flex items-center gap-3 mb-2">
            <input type="checkbox" checked={mesEnabled} disabled={mesBusy || user?.role !== 'HQ_ENGINEER'}
              onChange={async e => { setMesBusy(true); setMesError(''); try { await setMesEnabled(e.target.checked); } catch (error) { setMesError(error instanceof Error ? error.message : '설정 실패'); } finally { setMesBusy(false); } }} />
            <span>MES 작업지시 연동 활성화</span>
          </label>
          <p className="text-xs text-gray-500 mb-4">본사 엔지니어만 변경 · 꺼도 M20 생산 집계는 계속됩니다. 변경 후 작업지시는 POP에서 다시 연결하세요.</p>
          {mesError && <p role="alert" className="text-red-500 text-sm">{mesError}</p>}
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0 accent-blue-600"
              checked={startup?.enabled ?? false}
              disabled={startupBusy || !startup?.supported || !isAdmin}
              onChange={(event) => void changeStartup(event.target.checked)}
            />
            <span>
              <span className="block text-lg font-semibold text-gray-900 dark:text-white">Windows 로그인 시 자동 시작</span>
              <span className="block text-sm text-gray-500 mt-1">
                서버 PC에서 로그인하면 Docker, 웹앱, API, Agent와 카메라 서비스를 자동으로 기동합니다.
              </span>
            </span>
          </label>
          <div aria-live="polite" className="mt-3 text-sm text-gray-600 dark:text-gray-300">
            {startupBusy ? 'Windows 설정 확인 중…' : startup && (
              <>
                <p>서버 PC {startup.serverName} · {startup.enabled ? '자동 시작 활성화됨' : '자동 시작 비활성화됨'}</p>
                {startup.windowsUser && <p className="text-xs text-gray-500 mt-1">로그인 계정 {startup.windowsUser}</p>}
                {!startup.supported && <p className="mt-1">Windows 서버 PC에서 지원합니다.</p>}
                {startup.enabled && startup.report && (
                  <p className="text-xs text-gray-500 mt-1">
                    마지막 기동 확인 {new Date(startup.report.checkedAt).toLocaleString()} · {startup.report.message}
                  </p>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-gray-500 mt-2">업체 관리자와 본사 엔지니어가 변경할 수 있습니다.</p>
          {startupError && <p role="alert" className="text-sm text-red-500 mt-2">{startupError}</p>}
          <button type="button" onClick={() => void loadStartup()} disabled={startupBusy} className="mt-3 text-sm text-blue-600 hover:underline disabled:opacity-50">
            등록 상태 확인
          </button>
        </section>
      )}

      {/* 제어권 타이머 설정 */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              제어권 타이머
            </h2>
            <p className="text-sm text-gray-500 mt-1">
              모든 사용자에게 적용되는 제어권 유지 시간
            </p>
          </div>
          <div className="flex flex-wrap justify-end items-center gap-2">
            {CONTROL_LOCK_DURATION_OPTIONS.map((min) => (
              <button
                key={min}
                onClick={() => void saveControlLockDuration(min)}
                aria-pressed={controlLockDuration === min}
                disabled={!isAdmin || durationBusy}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  controlLockDuration === min
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {min}분
              </button>
            ))}
          </div>
        </div>
        {durationError && <p role="alert" className="text-sm text-red-700">{durationError}</p>}
        {!isAdmin && (
          <p className="text-xs text-gray-400 mt-2">관리자만 변경할 수 있습니다</p>
        )}
      </div>

      {canManageUsers(user) && <UserManagement />}

      {/* 푸시 알림 */}
      <PushNotificationSection />

      {/* 시스템 진단 */}
      {(isAdmin || user?.role === 'HQ_ENGINEER') && (
        <DiagnosticsSection />
      )}
    </div>
  );
}

// ── 푸시 알림 섹션 ──────────────────────────────────────────────

function PushNotificationSection() {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setSupported(ok);
    if (!ok) return;
    navigator.serviceWorker.ready.then((reg) => {
      reg.pushManager.getSubscription().then((sub) => {
        setSubscribed(!!sub);
      });
    });
  }, []);

  const handleSubscribe = async () => {
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const keyRes = await notificationApi.getVapidPublicKey();
      if (!keyRes.success || !keyRes.data?.publicKey) throw new Error('서버 VAPID 키 조회 실패');

      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setError('알림 권한이 거부되었습니다. 브라우저 설정에서 허용해주세요.');
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey),
      });

      await notificationApi.subscribe(sub.toJSON() as PushSubscriptionJSON);
      setSubscribed(true);
      setMsg('알림이 활성화되었습니다.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '알림 등록 실패');
    } finally {
      setLoading(false);
    }
  };

  const handleUnsubscribe = async () => {
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await notificationApi.unsubscribe(sub.endpoint);
        await sub.unsubscribe();
      }
      setSubscribed(false);
      setMsg('알림이 비활성화되었습니다.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '알림 해제 실패');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">알람 푸시 알림</h2>
          <p className="text-sm text-gray-500 mt-1">
            CNC 알람 발생 시 이 기기로 푸시 알림을 받습니다
          </p>
        </div>
        {supported ? (
          <button
            onClick={subscribed ? handleUnsubscribe : handleSubscribe}
            disabled={loading}
            className={`relative w-14 h-7 rounded-full transition-colors disabled:opacity-50 ${
              subscribed ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
            }`}
          >
            <span className={`absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${subscribed ? 'translate-x-7' : ''}`} />
          </button>
        ) : (
          <span className="text-xs text-gray-400">이 브라우저는 미지원</span>
        )}
      </div>

      {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
      {msg && <p className="mt-3 text-sm text-green-500">{msg}</p>}

      {supported && !subscribed && (
        <div className="mt-3 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg text-xs text-blue-600 dark:text-blue-400">
          <p className="font-semibold mb-1">📱 아이폰 사용자</p>
          <p>Safari에서 이 페이지를 열고 → 공유 버튼 → <strong>홈 화면에 추가</strong> 후 앱으로 실행하면 알림을 받을 수 있습니다. (iOS 16.4 이상)</p>
        </div>
      )}
    </div>
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return new Uint8Array([...rawData].map((c) => c.charCodeAt(0)));
}

// ── 시스템 진단 섹션 ────────────────────────────────────────────

type PingState = 'idle' | 'pinging' | 'ok' | 'fail';

function DiagnosticsSection() {
  const [loading, setLoading] = useState(false);
  const [diag, setDiag] = useState<DiagnosticsData | null>(null);
  const [pingMap, setPingMap] = useState<Record<string, PingState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await diagnosticsApi.getStatus();
      if (res.success && res.data) setDiag(res.data);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, []);

  const pingAgent = useCallback(async (agent: AgentDiagStatus) => {
    setPingMap((prev) => ({ ...prev, [agent.machineId]: 'pinging' }));
    try {
      const res = await diagnosticsApi.pingAgent(agent.machineId);
      const ok = res.success && (res.data as { status?: string })?.status === 'SUCCESS';
      setPingMap((prev) => ({ ...prev, [agent.machineId]: ok ? 'ok' : 'fail' }));
    } catch {
      setPingMap((prev) => ({ ...prev, [agent.machineId]: 'fail' }));
    }
  }, []);

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden mt-6">
      {/* 헤더 */}
      <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">시스템 진단</h2>
          <p className="text-sm text-gray-500">서비스 연결 상태 및 Agent 응답 확인</p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? (
            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            <RefreshIcon className="w-4 h-4" />
          )}
          점검 실행
        </button>
      </div>

      {/* 서비스 상태 */}
      {diag && (
        <div className="p-6 space-y-6">
          {/* 서비스 카드 */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <ServiceCard
              label="데이터베이스"
              connected={diag.services.database.connected}
              detail={diag.services.database.latencyMs != null
                ? `${diag.services.database.latencyMs}ms`
                : diag.services.database.error ?? ''}
            />
            <ServiceCard
              label="Redis"
              connected={diag.services.redis.connected}
              detail={diag.services.redis.error ?? ''}
            />
            <ServiceCard
              label="MQTT 브로커"
              connected={diag.services.mqtt.connected}
              detail={diag.services.mqtt.error ?? ''}
            />
            <ServiceCard
              label="WebSocket"
              connected={true}
              detail={`클라이언트 ${diag.services.websocket.clientCount}개`}
            />
          </div>

          {/* Agent 상태 테이블 */}
          <div>
            <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">
              Agent 연결 상태
            </h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-700">
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">장비 ID</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">장비명</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">IP</th>
                  <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase">텔레메트리</th>
                  <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase">PING</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {diag.agents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-gray-500">
                      등록된 장비가 없습니다
                    </td>
                  </tr>
                ) : (
                  diag.agents.map((agent) => {
                    const ping = pingMap[agent.machineId] ?? 'idle';
                    const lastSeen = agent.lastSeenMs != null
                      ? `${(agent.lastSeenMs / 1000).toFixed(0)}초 전`
                      : '-';
                    return (
                      <tr key={agent.machineId} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                        <td className="px-4 py-3 font-mono text-gray-600 dark:text-gray-300">
                          {agent.machineId}
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-900 dark:text-white">
                          {agent.machineName}
                        </td>
                        <td className="px-4 py-3 font-mono text-gray-500">
                          {agent.ipAddress}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {agent.online ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 rounded text-xs">
                              <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                              {lastSeen}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 rounded text-xs">
                              오프라인
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            onClick={() => pingAgent(agent)}
                            disabled={ping === 'pinging'}
                            className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                              ping === 'ok'   ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
                              ping === 'fail' ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400' :
                              ping === 'pinging' ? 'bg-gray-100 text-gray-400' :
                              'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400 hover:bg-blue-100'
                            } disabled:cursor-not-allowed`}
                          >
                            {ping === 'pinging' ? '응답 대기...' :
                             ping === 'ok'      ? 'PONG' :
                             ping === 'fail'    ? '타임아웃' :
                             'PING'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-gray-400">
            점검 시각: {new Date(diag.timestamp).toLocaleString('ko-KR')}
          </p>
        </div>
      )}

      {!diag && !loading && (
        <div className="p-8 text-center text-gray-500 text-sm">
          "점검 실행" 버튼을 눌러 시스템 상태를 확인하세요
        </div>
      )}
    </div>
  );
}

function ServiceCard({
  label,
  connected,
  detail,
}: {
  label: string;
  connected: boolean;
  detail: string;
}) {
  return (
    <div className={`rounded-lg border p-4 ${
      connected
        ? 'border-green-200 bg-green-50 dark:border-green-700/50 dark:bg-green-900/10'
        : 'border-red-200 bg-red-50 dark:border-red-700/50 dark:bg-red-900/10'
    }`}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">{label}</span>
        <span className={`w-2.5 h-2.5 rounded-full ${connected ? 'bg-green-500' : 'bg-red-500'}`} />
      </div>
      <p className={`text-xs ${connected ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
        {connected ? (detail || '연결됨') : (detail || '연결 실패')}
      </p>
    </div>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  );
}
