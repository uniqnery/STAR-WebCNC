// Dashboard Component

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMachineStore } from '../stores/machineStore';
import { useWebSocket } from '../hooks/useWebSocket';
import { machineApi, productionApi } from '../lib/api';
import { parsePopData, type PopData } from '../lib/popData';
import { dashboardDay, dashboardProductionByMachine } from '../lib/dashboardProduction';
import { DashboardProductionSummary } from './DashboardProductionSummary';
import { DashboardRunHistory, DashboardProductTrend } from './DashboardHistory';
import { CardView } from './CardView';
const FactoryDashboard = lazy(() => import('./factory/FactoryDashboard').then(module => ({ default: module.FactoryDashboard })));
import { MachineDetail } from './MachineDetail';
import { ProductionItemTable } from './pop/MachineProductionOverview';
import { groupProductionItems } from '../lib/productionItems';
import { calculateMachineStats } from '../lib/machineUtils';

type ViewMode = 'card' | 'factory';

const VIEW_MODE_KEY = 'star-webcnc-dashboard-view-mode-v3';

export function Dashboard() {
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    return localStorage.getItem(VIEW_MODE_KEY) === 'card' ? 'card' : 'factory';
  });

  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode);
    localStorage.setItem(VIEW_MODE_KEY, mode);
  };

  const {
    machines,

    isLoading,
    error,
    fetchMachines,
    selectMachine,
    setLoading,
  } = useMachineStore();

  const { isConnected, subscribe } = useWebSocket();
  const telemetryMap = useMachineStore(state => state.telemetryMap);
  const [detailMachineId, setDetailMachineId] = useState<string | null>(null);
  const openMachine = (id: string) => { selectMachine(id); setDetailMachineId(id); };
  // 푸시 알림으로 열면(/?machine=MC-001) 그 장비 상세보기를 바로 띄우고 주소에서 지운다.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedMachine = searchParams.get('machine');
  const machineCount = machines.length;
  useEffect(() => {
    if (!requestedMachine || machineCount === 0) return;
    if (useMachineStore.getState().machines.some(m => m.machineId === requestedMachine)) openMachine(requestedMachine);
    setSearchParams(params => { params.delete('machine'); return params; }, { replace: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedMachine, machineCount]);
  const [production, setProduction] = useState<{ data: PopData; at: number } | null>(null);
  const [selectedProductKey, setSelectedProductKey] = useState<string>();
  const [productionError, setProductionError] = useState(false);
  const [productionDay, setProductionDay] = useState(() => dashboardDay(Date.now()));
  const todayProduction = production && dashboardDay(production.at) === productionDay ? production.data : null;
  const productionByMachine = useMemo(() => dashboardProductionByMachine(todayProduction), [todayProduction]);

  const factoryRow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const row = factoryRow.current;
    if (!row) return;
    const fitHeight = () => {
      const top = row.getBoundingClientRect().top + window.scrollY;
      row.style.setProperty('--factory-row-height', Math.max(490, window.innerHeight - top - 24) + 'px');
    };
    const observer = new ResizeObserver(fitHeight);
    if (row.parentElement) observer.observe(row.parentElement);
    window.addEventListener('resize', fitHeight);
    fitHeight();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fitHeight);
    };
  }, [viewMode]);

  useEffect(() => {
    let cancelled = false, busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (cancelled || busy) return;
      setProductionDay(dashboardDay(Date.now()));
      if (document.hidden) { timer = setTimeout(refresh, 10000); return; }
      busy = true;
      try {
        const requestDay = dashboardDay(Date.now());
        const response = await productionApi.getStats('today', undefined, true);
        if (!response.success) throw new Error('Production unavailable');
        const data = parsePopData(response.data);
        if (!cancelled && requestDay === dashboardDay(Date.now())) {
          setProduction({ data, at: Date.now() }); setProductionError(false);
        }
      } catch { if (!cancelled) setProductionError(true); }
      finally { busy = false; if (!cancelled) timer = setTimeout(refresh, 10000); }
    };
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void refresh(); } };
    void refresh();
    document.addEventListener('visibilitychange', visible);
    return () => { cancelled = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const response = await machineApi.getDailyRunRates();
        if (!cancelled) useMachineStore.getState().setDailyRunRates(response.success && response.data ? response.data.items : []);
      } catch {
        if (!cancelled) useMachineStore.getState().setDailyRunRates([]);
      } finally {
        if (!cancelled) timer = setTimeout(refresh, 10000);
      }
    };
    void refresh();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  // Refresh names/settings even when localStorage already has a machine list.
  useEffect(() => {
    const loadMachines = async () => {
      const cached = useMachineStore.getState().machines.length > 0;
      if (!cached) setLoading(true);
      try {
        await fetchMachines({ metadataOnly: cached });
      } finally {
        if (!cached) setLoading(false);
      }
    };

    loadMachines();
  }, []);

  // Subscribe to all machines when connected
  useEffect(() => {
    if (isConnected && machines.length > 0) {
      const machineIds = machines.map((m) => m.machineId);
      subscribe(machineIds);
    }
  }, [isConnected, machines, subscribe]);

  // Calculate summary stats using utility function
  const liveMachines = machines.map(machine => ({ ...machine, realtime: machine.realtime && {
    ...machine.realtime, telemetry: telemetryMap[machine.machineId] ?? machine.realtime.telemetry,
  } }));
  const stats = calculateMachineStats(liveMachines);
  const itemRows = groupProductionItems(todayProduction?.products ?? []);
  const selectedProduct = itemRows.find(row => row.key === selectedProductKey) ?? itemRows[0];

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[var(--operator-accent)]"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="text-red-500 text-lg mb-2">{error}</div>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-[var(--operator-accent)] text-white rounded hover:brightness-90"
          >
            새로고침
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`operator-light text-[color:var(--operator-ink)] min-h-full p-6 max-lg:portrait:p-3 ${viewMode === 'factory' ? 'lg:flex lg:flex-col' : ''}`}>
      {/* Header */}
      <div className={`operator-title-row flex items-center justify-between ${viewMode === 'factory' ? 'lg:shrink-0 mb-3' : 'mb-6'}`}>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          대시보드
        </h1>

        <div className="flex flex-wrap justify-end items-center gap-2 sm:gap-4">
          {/* View Toggle */}
          <div className="vx-tabs flex items-center bg-white border border-slate-200 rounded-lg p-1">
            <button
              data-active={viewMode === 'card' || undefined}
              onClick={() => setViewMode('card')}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                viewMode === 'card'
                  ? 'bg-[var(--operator-accent-soft)] text-[color:var(--operator-ink)]'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              카드뷰
            </button>
            <button
              data-active={viewMode === 'factory' || undefined}
              onClick={() => setViewMode('factory')}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                viewMode === 'factory'
                  ? 'bg-[var(--operator-accent-soft)] text-[color:var(--operator-ink)]'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              3D 뷰
            </button>
          </div>

          {/* Connection Status */}
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected ? 'bg-green-500' : 'bg-red-500'
              }`}
            />
            <span className="text-sm text-gray-500">
              {isConnected ? '실시간 연결됨' : '연결 끊김'}
            </span>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <DashboardProductionSummary data={todayProduction} stats={stats}
        updatedAt={todayProduction ? production?.at ?? null : null} error={productionError} />
      {viewMode === 'card' ? (
        <>
          <div className="mb-4"><ProductionItemTable rows={itemRows} today loaded={!!todayProduction} /></div>
          <CardView machines={machines} onSelectMachine={openMachine} productionByMachine={productionByMachine} />
        </>
      ) : (
        <div ref={factoryRow} className="grid min-w-0 gap-3 lg:h-[var(--factory-row-height,34rem)] lg:grid-cols-3 lg:grid-rows-1">
          {/* 모바일·태블릿 세로: 묶음을 풀어 3D → 품목표 → 품목 추이 → 가동 이력 순서로 놓는다 */}
          <div className="order-2 min-w-0 max-lg:portrait:contents max-lg:portrait:[&>*:last-child]:order-last lg:order-1 lg:col-span-2 lg:min-h-0 lg:grid lg:grid-rows-[minmax(0,7fr)_minmax(0,3fr)] lg:gap-3">
            <Suspense fallback={<p>3D 뷰를 불러오는 중입니다.</p>}>
              <FactoryDashboard machines={liveMachines} onSelect={openMachine} />
            </Suspense>
            <DashboardRunHistory data={todayProduction} machines={machines} />
          </div>
          <div className="order-1 grid min-w-0 gap-3 max-lg:portrait:contents lg:order-2 lg:min-h-0 lg:grid-rows-[minmax(0,45fr)_minmax(0,55fr)] lg:[&>section]:flex lg:[&>section]:min-h-0 lg:[&>section]:flex-col">
            <ProductionItemTable rows={itemRows} today loaded={!!todayProduction} selectedKey={selectedProduct?.key} onSelect={setSelectedProductKey} />
            <DashboardProductTrend data={todayProduction} product={selectedProduct} />
          </div>
        </div>
      )}
      {detailMachineId && <MachineDetail key={detailMachineId} machineId={detailMachineId}
        production={productionByMachine[detailMachineId]} onClose={() => setDetailMachineId(null)} />}
    </div>
  );
}
