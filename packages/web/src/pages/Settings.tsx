// Settings Page - 시스템 설정

import { useState, useCallback, useEffect, useRef } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useMachineStore, useControlLockDuration } from '../stores/machineStore';
import { useCameraStore, CameraConfig, cameraForServer } from '../stores/cameraStore';
import { diagnosticsApi, DiagnosticsData, AgentDiagStatus, settingsApi, notificationApi, cameraServerApi } from '../lib/api';
import type { WindowsStartupStatus } from '../lib/api';
import { useFeatureStore } from '../stores/featureStore';
import { ProfileSettings } from '../components/ProfileSettings';
import { UserManagement } from '../components/UserManagement';
import { PasswordChange } from '../components/PasswordChange';
import { InstallationSetup } from '../components/InstallationSetup';

export function Settings() {
  const user = useAuthStore((state) => state.user);
  const machines = useMachineStore((state) => state.machines);
  const {
    cameraEnabled, cameras,
    setCameraEnabled, addCamera, updateCamera, removeCamera,
  } = useCameraStore();
  const controlLockDuration = useControlLockDuration();
  const setControlLockDuration = useMachineStore((s) => s.setControlLockDuration);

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

  const [editingCamera, setEditingCamera] = useState<CameraConfig | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [cameraSaving, setCameraSaving] = useState(false);
  const [cameraSaveError, setCameraSaveError] = useState('');

  const openCreateModal = () => {
    setCameraSaveError('');
    setEditingCamera({
      id: `cam-${Date.now()}`,
      name: '',
      ipAddress: '',
      rtspPort: 554,
      username: 'admin',
      password: '',
      streamPath: '',
      enabled: true,
    });
    setIsCreating(true);
  };

  const openEditModal = (camera: CameraConfig) => {
    setCameraSaveError('');
    setEditingCamera({ ...camera, password: '' }); // 비밀번호는 재입력
    setIsCreating(false);
  };

  const handleSave = async () => {
    if (!editingCamera) return;
    setCameraSaving(true); setCameraSaveError('');
    try {
      const cam = { ...editingCamera };
      if (cam.password) cam.password = btoa(cam.password);
      else if (!isCreating) cam.password = cameras.find(current => current.id === cam.id)?.password ?? '';
      const next = isCreating ? [...cameras, cam] : cameras.map(current => current.id === cam.id ? cam : current);
      const result = await cameraServerApi.saveConfigs(next.map(cameraForServer));
      if (!result.success) { setCameraSaveError(result.error?.message || '카메라 설정 저장에 실패했습니다.'); return; }
      if (isCreating) addCamera(cam); else updateCamera(cam.id, cam);
      await useCameraStore.getState().loadFromServer();
      setEditingCamera(null);
    } catch { setCameraSaveError('카메라 설정을 저장하지 못했습니다. 연결 상태를 확인하세요.'); }
    finally { setCameraSaving(false); }
  };

  const handleDelete = (id: string) => {
    removeCamera(id);
  };

  return (
    <div className="p-6 max-w-4xl">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">시스템 설정</h1>
        <p className="text-gray-500">제어권 타이머, 카메라 연동 및 시스템 옵션 관리</p>
      </div>

      <ProfileSettings />
      {user?.role === 'HQ_ENGINEER' && <InstallationSetup />}
      <PasswordChange />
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
              장비 제어권 자동 해제 시간 설정
            </p>
          </div>
          <div className="flex items-center gap-2">
            {[5, 10].map((min) => (
              <button
                key={min}
                onClick={() => setControlLockDuration(min)}
                disabled={!isAdmin}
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
        {!isAdmin && (
          <p className="text-xs text-gray-400 mt-2">관리자만 변경할 수 있습니다</p>
        )}
      </div>

      {/* 카메라 연동 토글 */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              카메라 연동
            </h2>
            <p className="text-sm text-gray-500 mt-1">
              IP 카메라 실시간 영상 스트리밍 (RTSP → WebRTC)
            </p>
          </div>
          <button
            onClick={() => setCameraEnabled(!cameraEnabled)}
            disabled={!isAdmin}
            className={`relative w-14 h-7 rounded-full transition-colors ${
              cameraEnabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${
                cameraEnabled ? 'translate-x-7' : ''
              }`}
            />
          </button>
        </div>
        {!isAdmin && (
          <p className="text-xs text-gray-400 mt-2">관리자만 변경할 수 있습니다</p>
        )}
      </div>

      {/* 카메라 목록 (활성화 시에만) */}
      {cameraEnabled && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              등록된 카메라
            </h2>
            {isAdmin && (
              <button
                onClick={openCreateModal}
                className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
              >
                + 카메라 추가
              </button>
            )}
          </div>

          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-700">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">No.</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">이름</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">IP 주소</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">연결 장비</th>
                <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase">상태</th>
                {isAdmin && (
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase">작업</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-600">
              {cameras.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 6 : 5} className="px-4 py-8 text-center text-gray-500">
                    등록된 카메라가 없습니다
                  </td>
                </tr>
              ) : (
                cameras.map((cam, index) => {
                  const assignedMachine = machines.find((m) => m.machineId === cam.assignedMachineId);
                  return (
                    <tr key={cam.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                      <td className="px-4 py-3 text-sm text-gray-500">{index + 1}</td>
                      <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-white">
                        {cam.name}
                      </td>
                      <td className="px-4 py-3 text-sm font-mono text-gray-500">
                        {cam.ipAddress}:{cam.rtspPort}
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-500">
                        {assignedMachine?.name || (cam.assignedMachineId ? cam.assignedMachineId : '-')}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {cam.enabled ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 rounded text-xs font-medium">
                            <span className="w-1.5 h-1.5 bg-green-500 rounded-full" />
                            활성
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 rounded text-xs">
                            비활성
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => openEditModal(cam)}
                              className="text-blue-600 hover:text-blue-700 text-sm"
                            >
                              편집
                            </button>
                            <button
                              onClick={() => handleDelete(cam.id)}
                              className="text-red-500 hover:text-red-600 text-sm"
                            >
                              삭제
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 카메라 등록/편집 모달 */}
      {editingCamera && (
        <CameraModal
          camera={editingCamera}
          machines={machines}
          isCreating={isCreating}
          saving={cameraSaving}
          saveError={cameraSaveError}
          onChange={setEditingCamera}
          onSave={handleSave}
          onCancel={() => setEditingCamera(null)}
        />
      )}

      {isAdmin && <UserManagement />}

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

// ── 카메라 등록/편집 모달 ────────────────────────────────────────
export function CameraModal({
  camera,
  machines,
  isCreating,
  saving = false,
  saveError = '',
  onChange,
  onSave,
  onCancel,
}: {
  camera: CameraConfig;
  machines: { machineId: string; name: string }[];
  isCreating: boolean;
  saving?: boolean;
  saveError?: string;
  onChange: (cam: CameraConfig) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const fingerprint = (value: CameraConfig) => JSON.stringify([value.ipAddress.trim(), value.rtspPort, value.username, value.password, value.streamPath]);
  const initialConnection = useRef(fingerprint(camera));
  const [checking, setChecking] = useState(false);
  const [manual, setManual] = useState(false);
  const [verified, setVerified] = useState<string | null>(null);
  const [checkMessage, setCheckMessage] = useState('');
  const update = (field: keyof CameraConfig, value: string | number | boolean) => {
    if (['ipAddress', 'rtspPort', 'username', 'password', 'streamPath'].includes(field)) { setVerified(null); setCheckMessage(''); }
    onChange({ ...camera, [field]: value });
  };

  const connectionKey = fingerprint(camera);
  const isValid = camera.name.trim() && camera.ipAddress.trim() && (verified === connectionKey || (!isCreating && initialConnection.current === connectionKey));
  const checkConnection = async () => {
    setChecking(true); setVerified(null); setCheckMessage('');
    try {
      const result = await cameraServerApi.discover({ id: camera.id, ipAddress: camera.ipAddress.trim(), rtspPort: camera.rtspPort,
        username: camera.username, password: camera.password, streamPath: camera.streamPath, manual });
      if (result.success && result.data) {
        const updated = { ...camera, streamPath: result.data.streamPath };
        onChange(updated); setVerified(fingerprint(updated)); setCheckMessage('영상 연결을 확인했습니다.');
      } else setCheckMessage(result.error?.message || '카메라 연결을 확인하지 못했습니다.');
    } catch { setCheckMessage('서버에 연결하지 못했습니다. 잠시 후 다시 확인하세요.'); }
    finally { setChecking(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-[480px] max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
          {isCreating ? '카메라 등록' : '카메라 편집'}
        </h3>

        <fieldset disabled={checking || saving} className="space-y-4 min-w-0">
          {/* 이름 */}
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">카메라 이름</label>
            <input
              type="text"
              value={camera.name}
              onChange={(e) => update('name', e.target.value)}
              placeholder="CAM-1호기"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
            />
          </div>

          {/* IP */}
          <div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">IP 주소</label>
              <input
                type="text"
                value={camera.ipAddress}
                onChange={(e) => update('ipAddress', e.target.value)}
                placeholder="192.168.2.201"
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono"
              />
            </div>
          </div>

          {/* 계정 + 비밀번호 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">사용자 ID</label>
              <input
                type="text"
                value={camera.username}
                onChange={(e) => update('username', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                비밀번호 {!isCreating && <span className="text-gray-400">(빈칸=유지)</span>}
              </label>
              <input
                type="password"
                value={camera.password}
                onChange={(e) => update('password', e.target.value)}
                placeholder={isCreating ? '' : '****'}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <button type="button" onClick={() => void checkConnection()} disabled={!camera.ipAddress.trim()}
              className="w-full px-3 py-2 rounded-lg bg-blue-600 text-white text-sm disabled:opacity-50">
              {checking ? '연결 확인 중…' : '연결 확인'}
            </button>
            {checkMessage && <p role="status" className={`text-sm ${verified === connectionKey ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>{checkMessage}</p>}
          </div>
          <details>
            <summary className="text-sm text-gray-500 cursor-pointer">고급 설정</summary>
            <div className="space-y-3 pt-3">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">RTSP 포트</label>
                <input type="number" min={1} max={65535} value={camera.rtspPort}
                  onChange={event => update('rtspPort', Number(event.target.value))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm" />
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-500">
                <input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)} />영상 경로 직접 지정
              </label>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">스트림 경로</label>
            <input
              type="text"
              value={camera.streamPath}
              disabled={!manual}
              onChange={(e) => update('streamPath', e.target.value)}
              placeholder="/Streaming/Channels/101"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono"
            />
          </div>
            </div>
          </details>

          {/* 연결 장비 */}
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">연결 장비</label>
            <select
              value={camera.assignedMachineId || ''}
              onChange={(e) => update('assignedMachineId', e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
            >
              <option value="">미지정</option>
              {machines.map((m) => (
                <option key={m.machineId} value={m.machineId}>{m.name}</option>
              ))}
            </select>
          </div>

          {/* 기본 배율 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-gray-500">기본 배율</label>
              <span className="text-xs font-mono text-blue-400">{(camera.defaultZoom ?? 1.0).toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={4.0}
              step={0.1}
              value={camera.defaultZoom ?? 1.0}
              onChange={(e) => update('defaultZoom', parseFloat(e.target.value))}
              className="w-full accent-blue-500"
            />
            <div className="flex justify-between text-xs text-gray-400 mt-0.5">
              <span>1.0x</span><span>2.0x</span><span>3.0x</span><span>4.0x</span>
            </div>
          </div>

          {/* 해상도 / FPS */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">출력 가로 해상도 (px)</label>
              <input
                type="number"
                min={320}
                max={3840}
                step={160}
                value={camera.width ?? 1280}
                onChange={(e) => update('width', parseInt(e.target.value) || 1280)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">FPS</label>
              <input
                type="number"
                min={1}
                max={60}
                step={1}
                value={camera.fps ?? 20}
                onChange={(e) => update('fps', parseInt(e.target.value) || 20)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white"
              />
            </div>
          </div>

          {/* 활성화 */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-700 dark:text-gray-300">카메라 활성화</span>
            <button
              onClick={() => update('enabled', !camera.enabled)}
              className={`relative w-12 h-6 rounded-full transition-colors ${
                camera.enabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                  camera.enabled ? 'translate-x-6' : ''
                }`}
              />
            </button>
          </div>
        </fieldset>

        {/* 버튼 */}
        {saveError && <p role="alert" className="text-sm text-red-500 mt-3">{saveError}</p>}
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-200 dark:border-gray-700">
          <button
            onClick={onCancel}
            disabled={checking || saving}
            className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            취소
          </button>
          <button
            onClick={onSave}
            disabled={!isValid || checking || saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? '저장 중…' : isCreating ? '등록' : '저장'}
          </button>
        </div>
      </div>
    </div>
  );
}
