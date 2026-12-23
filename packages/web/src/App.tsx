import { authApi } from './lib/api';
import { useEffect, Component, ReactNode, useState, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { canViewAuditLog, useAuthStore } from './stores/authStore';
import { useFeatureStore } from './stores/featureStore';
import { useScreenTheme } from './stores/screenThemeStore';
import { useMachineStore } from './stores/machineStore';
import { useCameraStore } from './stores/cameraStore';
import { Login } from './components/Login';
import { Register } from './components/Register';
import { AccountRecovery } from './pages/AccountRecovery';
import { PasswordChange } from './components/PasswordChange';
import { Layout } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { RemoteControl } from './pages/RemoteControl';
import { Scheduler } from './pages/Scheduler';
import { Alarms } from './pages/Alarms';
import { Transfer } from './pages/Transfer';
import { POP } from './pages/POP';
import { WorkOrder } from './pages/WorkOrder';
import { AuditLog } from './pages/AuditLog';
import { Settings } from './pages/Settings';
import { AccountSettings } from './pages/AccountSettings';
import { InstallationSettings } from './pages/InstallationSettings';
import { TemplateEditor } from './pages/TemplateEditor';
import { AlarmGuides } from './pages/AlarmGuides';
const FactoryStudioEditor = lazy(() => import('./components/factory/FactoryStudioEditor').then(module => ({ default: module.FactoryStudioEditor })));
import { PanelEditor } from './pages/PanelEditor';
import { MachineAdmin } from './pages/MachineAdmin';
import { InterlockEditor } from './pages/InterlockEditor';
import { SchedulerConfig } from './pages/SchedulerConfig';
import { Simtos } from './pages/Simtos';
import { Monitoring } from './pages/Monitoring';
import { useTemplateSync } from './hooks/useTemplateSync';
import { useAccountSync } from './hooks/useAccountSync';
import { restorePersistentSession } from './lib/restoreSession';
import { refreshSession } from './lib/refreshSession';

// ── Copy Button ───────────────────────────────────────────
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      onClick={handleCopy}
      className="absolute top-2 right-2 px-2 py-1 text-xs bg-gray-200 dark:bg-gray-600 hover:bg-gray-300 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded transition-colors"
    >
      {copied ? '복사됨 ✓' : '복사'}
    </button>
  );
}

// ── Error Boundary ────────────────────────────────────────
class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack: string }) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-100 dark:bg-gray-900 p-8">
          <div className="max-w-2xl w-full bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
            <h2 className="text-xl font-bold text-red-600 mb-3">렌더링 오류</h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
              페이지를 표시하는 중 오류가 발생했습니다. 아래 메시지를 개발자에게 전달해 주세요.
            </p>
            <div className="relative">
              <pre className="bg-gray-100 dark:bg-gray-700 rounded p-3 text-xs text-red-600 dark:text-red-400 overflow-auto whitespace-pre-wrap max-h-60">
                {this.state.error.message}
                {'\n\n'}
                {this.state.error.stack}
              </pre>
              <CopyButton text={`${this.state.error.message}\n\n${this.state.error.stack ?? ''}`} />
            </div>
            <button
              onClick={() => this.setState({ error: null })}
              className="mt-4 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 text-sm"
            >
              다시 시도
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── 구버전 Mock 캐시 초기화 ───────────────────────────────
// v1.1.0 이전 버전의 localStorage에 저장된 mock 데이터를 자동 삭제
const CACHE_VERSION_KEY = 'star-webcnc-cache-version';
const CURRENT_CACHE_VERSION = '2';

function clearStaleMockCache() {
  const stored = localStorage.getItem(CACHE_VERSION_KEY);
  if (stored !== CURRENT_CACHE_VERSION) {
    const keysToRemove = [
      'star-webcnc-machines',
      'star-webcnc-scheduler-jobs',
      'star-webcnc-dnc-config',
      'star-webcnc-program-transfer-config',
      'star-webcnc-templates',
    ];
    keysToRemove.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(CACHE_VERSION_KEY, CURRENT_CACHE_VERSION);
    console.info('[Star-WebCNC] localStorage cache cleared (v' + CURRENT_CACHE_VERSION + ')');
  }
}

// 앱 로드 시 즉시 실행 (렌더링 전)
clearStaleMockCache();

// ── WebSocket lifecycle + machines loading on login ───────
function WsConnector() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const mustChangePassword = useAuthStore(s => !!s.user?.mustChangePassword);
  useTemplateSync(isAuthenticated && !mustChangePassword);
  useAccountSync(isAuthenticated);
  const accessToken = useAuthStore((s) => s.accessToken);
  const setAuth = useAuthStore((s) => s.setAuth);
  const testRole = useAuthStore((s) => s.testRole);
  useEffect(() => {
    if (!isAuthenticated || !accessToken || mustChangePassword) return;
    const load = () => { void useFeatureStore.getState().load().catch(() => undefined); };
    load(); const timer = setInterval(load, 15000); return () => clearInterval(timer);
  }, [isAuthenticated, accessToken, mustChangePassword]);
  const activityUserId = useAuthStore(s => s.user?.id);
  const canRecordActivity = isAuthenticated && !!accessToken && !mustChangePassword;
  useEffect(() => {
    if (!activityUserId || !canRecordActivity) return;
    let pending = false;
    const record = async () => {
      if (document.visibilityState !== 'visible' || pending) return;
      pending = true;
      try { await authApi.recordActivity(); }
      catch { /* Retry on the next foreground visit or timer tick. */ }
      finally { pending = false; }
    };
    void record();
    window.addEventListener('online', record);
    document.addEventListener('visibilitychange', record);
    const timer = setInterval(record, 5 * 60 * 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', record);
      document.removeEventListener('visibilitychange', record);
    };
  }, [activityUserId, canRecordActivity]);
  const logout = useAuthStore((s) => s.logout);
  const initWebSocket = useMachineStore((s) => s.initWebSocket);
  const destroyWebSocket = useMachineStore((s) => s.destroyWebSocket);
  const fetchMachines = useMachineStore((s) => s.fetchMachines);

  // Temporary offline/server errors retain the session and retry after reconnection.
  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async () => {
      if (!active || document.visibilityState === 'hidden') return;
      const before = useAuthStore.getState();
      try {
        if (!before.isAuthenticated) {
          const session = await restorePersistentSession();
          if (active && session && useAuthStore.getState().authEpoch === before.authEpoch)
            setAuth(session.user, session.accessToken, true);
        } else if (!before.accessToken) {
          const result = await refreshSession();
          if (result.status === 'unavailable') throw new Error('Temporary connection failure');
          if (active && result.status === 'invalid' && useAuthStore.getState().authEpoch === before.authEpoch) logout();
        }
      } catch { if (active) { clearTimeout(timer); timer = setTimeout(() => { void attempt(); }, 5000); } }
    };
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void attempt(); } };
    void attempt(); window.addEventListener('online', visible); document.addEventListener('visibilitychange', visible);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('online', visible); document.removeEventListener('visibilitychange', visible); };
  }, [isAuthenticated, setAuth, logout]);

  useEffect(() => {
    if (isAuthenticated && accessToken && !mustChangePassword) {
      initWebSocket(accessToken);
      void fetchMachines();
      void (useCameraStore.getState() as unknown as { loadFromServer: () => Promise<void> }).loadFromServer();
    } else {
      destroyWebSocket();
    }
    return () => {
      destroyWebSocket();
    };
  }, [isAuthenticated, accessToken, mustChangePassword, testRole, initWebSocket, destroyWebSocket, fetchMachines]);

  return null;
}

// Protected Route wrapper
// 푸시 알림으로 연 장비 상세보기 주소(/?machine=…)는 로그인 뒤 그 화면으로 돌아온다.
const AFTER_LOGIN_KEY = 'star-after-login';
const isMachineDetailUrl = (url: string) => /^\/\?machine=[^&/]+$/.test(url);

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const mustChangePassword = useAuthStore(state => state.user?.mustChangePassword);
  const location = useLocation();

  if (!isAuthenticated) {
    const target = location.pathname + location.search;
    if (isMachineDetailUrl(target)) sessionStorage.setItem(AFTER_LOGIN_KEY, target);
    return <Navigate to="/login" replace />;
  }

  if (mustChangePassword) return <div className="min-h-screen bg-gray-100 dark:bg-gray-900 px-[16px] py-[32px] flex items-center justify-center"><div className="w-full max-w-[400px]"><PasswordChange required /></div></div>;
  return <Layout>{children}</Layout>;
}

// Public Route wrapper (redirect if authenticated)
function PublicRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  if (isAuthenticated) {
    const saved = sessionStorage.getItem(AFTER_LOGIN_KEY);
    sessionStorage.removeItem(AFTER_LOGIN_KEY);
    return <Navigate to={saved && isMachineDetailUrl(saved) ? saved : '/'} replace />;
  }

  return <>{children}</>;
}

/** 앱이 이미 열려 있을 때 푸시 알림을 누르면 서비스 워커가 보낸 주소로 이동한다(public/sw.js). */
function PushNavigation() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const url = event.data?.type === 'open-url' ? String(event.data.url ?? '') : '';
      if (isMachineDetailUrl(url)) navigate(url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);
  return null;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

function App() {
  const userId = useAuthStore((state) => state.user?.id);
  const accountId = useScreenTheme((state) => state.accountId);
  const theme = useScreenTheme((state) => state.theme);
  const loadTheme = useScreenTheme((state) => state.load);
  useEffect(() => { void loadTheme(userId); }, [loadTheme, userId]);
  useEffect(() => {
    const own = Boolean(userId && userId === accountId);
    // 바이올렛은 다크 화면 위에 색·모양만 덮는 모드라 dark 클래스도 함께 켠다.
    const violet = own && theme === 'violet';
    document.documentElement.classList.toggle('dark', violet || (own && theme === 'dark'));
    document.documentElement.classList.toggle('theme-violet', violet);
    return () => { document.documentElement.classList.remove('dark', 'theme-violet'); };
  }, [accountId, theme, userId]);
  const showAuditLog = useAuthStore(state => canViewAuditLog(state.user));
  return (
    <ErrorBoundary>
      <ScrollToTop />
      <PushNavigation />
      <WsConnector />
      <Routes>
      {/* Public Routes */}
      <Route
        path="/login"
        element={
          <PublicRoute>
            <Login />
          </PublicRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicRoute>
            <Register />
          </PublicRoute>
        }
      />

      <Route path="/account/find-id" element={<AccountRecovery key="find-id" mode="find-id" />} />
      <Route path="/account/forgot-password" element={<AccountRecovery key="forgot-password" mode="forgot-password" />} />
      <Route path="/account/reset" element={<AccountRecovery key="reset" mode="reset" />} />

      {/* Protected Routes */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/remote"
        element={
          <ProtectedRoute>
            <RemoteControl />
          </ProtectedRoute>
        }
      />

      <Route
        path="/scheduler"
        element={
          <ProtectedRoute>
            <Scheduler />
          </ProtectedRoute>
        }
      />

      <Route
        path="/monitoring"
        element={
          <ProtectedRoute>
            <Monitoring />
          </ProtectedRoute>
        }
      />

      <Route
        path="/transfer"
        element={
          <ProtectedRoute>
            <Transfer />
          </ProtectedRoute>
        }
      />

      <Route
        path="/transfer/programs"
        element={<ProtectedRoute><Transfer /></ProtectedRoute>}
      />
      <Route
        path="/transfer/backup"
        element={<ProtectedRoute><Transfer activeTab="backup" /></ProtectedRoute>}
      />

      <Route
        path="/simtos"
        element={
          <ProtectedRoute>
            <Simtos />
          </ProtectedRoute>
        }
      />

      <Route
        path="/alarms"
        element={
          <ProtectedRoute>
            <Alarms />
          </ProtectedRoute>
        }
      />

      <Route
        path="/pop"
        element={
          <ProtectedRoute>
            <POP />
          </ProtectedRoute>
        }
      />

      <Route
        path="/work-orders"
        element={
          <ProtectedRoute>
            <WorkOrder />
          </ProtectedRoute>
        }
      />

      <Route
        path="/audit"
        element={
          <ProtectedRoute>
            {showAuditLog ? <AuditLog /> : <Navigate to="/" replace />}
          </ProtectedRoute>
        }
      />

      <Route
        path="/account/settings"
        element={<ProtectedRoute><AccountSettings /></ProtectedRoute>}
      />
      <Route
        path="/admin/setup"
        element={<ProtectedRoute><InstallationSettings /></ProtectedRoute>}
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <Settings />
          </ProtectedRoute>
        }
      />

      {/* Hidden admin routes (URL access only, not in sidebar) */}
      <Route
        path="/admin/alarm-guides"
        element={
          <ProtectedRoute>
            <AlarmGuides />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/templates"
        element={
          <ProtectedRoute>
            <TemplateEditor />
          </ProtectedRoute>
        }
      />

      <Route path="/admin/templates/factory-studio" element={
        <ProtectedRoute><Suspense fallback={<p className="p-6">Factory Studio를 불러오는 중입니다.</p>}><FactoryStudioEditor /></Suspense></ProtectedRoute>
      } />
      <Route
        path="/admin/panel-editor"
        element={
          <ProtectedRoute>
            <PanelEditor />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/machines"
        element={
          <ProtectedRoute>
            <MachineAdmin />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/interlocks"
        element={
          <ProtectedRoute>
            <InterlockEditor />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/scheduler-config"
        element={
          <ProtectedRoute>
            <SchedulerConfig />
          </ProtectedRoute>
        }
      />

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ErrorBoundary>
  );
}

export default App;
