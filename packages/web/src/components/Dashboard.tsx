// Dashboard Component

import { useEffect, useMemo, useState } from 'react';
import { useMachineStore } from '../stores/machineStore';
import { useWebSocket } from '../hooks/useWebSocket';
import { machineApi, productionApi } from '../lib/api';
import { parsePopData, type PopData } from '../lib/popData';
import { dashboardDay, dashboardProductionByMachine } from '../lib/dashboardProduction';
import { DashboardProductionSummary } from './DashboardProductionSummary';
import { CardView } from './CardView';
import { FactoryView } from './FactoryView';
import { MachineDetail } from './MachineDetail';
import { ProductionItemTable } from './pop/MachineProductionOverview';
import { groupProductionItems } from '../lib/productionItems';
import { calculateMachineStats } from '../lib/machineUtils';

type ViewMode = 'card' | 'factory';

const VIEW_MODE_KEY = 'star-webcnc-dashboard-view-mode';

export function Dashboard() {
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    return (localStorage.getItem(VIEW_MODE_KEY) as ViewMode) || 'card';
  });

  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode);
    localStorage.setItem(VIEW_MODE_KEY, mode);
  };

  const {
    machines,
    selectedMachineId,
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
  const [production, setProduction] = useState<{ data: PopData; at: number } | null>(null);
  const [productionError, setProductionError] = useState(false);
  const [productionDay, setProductionDay] = useState(() => dashboardDay(Date.now()));
  const todayProduction = production && dashboardDay(production.at) === productionDay ? production.data : null;
  const productionByMachine = useMemo(() => dashboardProductionByMachine(todayProduction), [todayProduction]);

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
        const response = await productionApi.getStats('today');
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
    <div className={`operator-light text-[color:var(--operator-ink)] min-h-full p-6 ${viewMode === 'factory' ? 'lg:flex lg:flex-col' : ''}`}>
      {/* Header */}
      <div className={`operator-title-row flex items-center justify-between ${viewMode === 'factory' ? 'lg:shrink-0 mb-3' : 'mb-6'}`}>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          대시보드
        </h1>

        <div className="flex flex-wrap justify-end items-center gap-2 sm:gap-4">
          {/* View Toggle */}
          <div className="flex items-center bg-white border border-slate-200 rounded-lg p-1">
            <button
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
              onClick={() => setViewMode('factory')}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                viewMode === 'factory'
                  ? 'bg-[var(--operator-accent-soft)] text-[color:var(--operator-ink)]'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              레이아웃뷰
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
      <div className="mb-4"><ProductionItemTable rows={itemRows} today loaded={!!todayProduction} /></div>

      {/* Main Content - View Based */}
      {viewMode === 'card' ? (
        <CardView machines={machines} onSelectMachine={openMachine} productionByMachine={productionByMachine} />
      ) : (
        <div className="lg:h-[min(68vh,52rem)] lg:min-h-[26rem]">
          <FactoryView
            machines={machines}
            onSelectMachine={openMachine}
            selectedMachineId={selectedMachineId}
            productionByMachine={productionByMachine}
          />
        </div>
      )}
      {detailMachineId && <MachineDetail key={detailMachineId} machineId={detailMachineId}
        production={productionByMachine[detailMachineId]} onClose={() => setDetailMachineId(null)} />}
    </div>
  );
}
