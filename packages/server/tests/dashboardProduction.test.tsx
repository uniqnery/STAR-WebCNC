import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { dashboardCounterProgress, dashboardDay, dashboardInteger, dashboardProductionByMachine } from '../../web/src/lib/dashboardProduction';
import type { PopData } from '../../web/src/lib/popData';
import type { TelemetryData, Machine } from '../../web/src/stores/machineStore';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../web/src/stores/machineStore', () => ({
  useMachineStore: (select?: any) => {
    const state = { telemetryMap: {}, dailyRunRates: {}, activeAlarms: {}, selectMachine: vi.fn() };
    return select ? select(state) : state;
  },
}));
vi.mock('../../web/src/stores/layoutStore', async importOriginal => {
  const actual = await importOriginal<typeof import('../../web/src/stores/layoutStore')>();
  return { ...actual, useLayoutStore: Object.assign(() => actual.useLayoutStore.getState(), actual.useLayoutStore) };
});
import { CardView, MachineStatusCard } from '../../web/src/components/CardView';
import { FactoryView } from '../../web/src/components/FactoryView';
import { useLayoutStore } from '../../web/src/stores/layoutStore';
import { DashboardProductionSummary } from '../../web/src/components/DashboardProductionSummary';

const data: PopData = { stats: [{ machineId: 'MC-001', machineName: '1호기', totalParts: 128, targetParts: 900, estimatedParts: 3 }],
  chart: [{ date: '08시', production: 12 }, { date: '09시', production: 65 }, { date: '10시', production: 51 }],
  products: [
    { runKey: 'new', machineId: 'MC-001', productionName: '샤프트 A · 최근 작업지시 제품', programNo: 'O4592', commentSource: 'mes', contextStatus: 'matched', partsCount: 28, firstAt: '2026-12-01T02:00:00Z', lastAt: '2026-12-01T03:00:00Z' },
    { runKey: 'old', machineId: 'MC-001', productionName: '이전 생산 제품', programNo: 'O1111', commentSource: 'program', contextStatus: 'matched', partsCount: 100, firstAt: '2026-12-01T01:00:00Z', lastAt: '2026-12-01T02:00:00Z' },
  ], recent: [], mesEnabled: true, states: [{ machineCode: 'MC-001', running: 8640, idle: 1200, alarm_stop: 60, unknown: 300 }] };
const machine = { id: 'm1', machineId: 'MC-001', name: '1호기 (SR-20R4A)', realtime: { status: 'online', telemetry: { runState: 0, programNo: 'O4592', partsCount: 320, presetCount: 500, mode: 'MEM', cycleTime: 6, path1: { programNo: 'O4592', programComment: '현재 CNC 코멘트' } } } } as Machine;

describe('dashboard production semantics', () => {
  it('keeps POP daily production separate from CNC count and target, retaining the latest resolved name', () => {
    const result = dashboardProductionByMachine(data);
    expect(result['MC-001']).toMatchObject({ totalParts: 128, recentName: '샤프트 A · 최근 작업지시 제품', estimatedParts: 3 });
    expect(result['MC-002']).toBeUndefined();
    expect(data.products[0].runKey).toBe('new');
  });
  it('does not manufacture production on loading or missing rows', () => {
    expect(dashboardProductionByMachine(null)).toEqual({});
    expect(dashboardInteger(undefined)).toBe('—');
    expect(dashboardInteger(0)).toBe('0');
  });
  it.each([[320, 500, 64], [0, 500, 0], [600, 500, 100], [1, 0, null], [-1, 500, null], [NaN, 500, null]])(
    'validates and clamps CNC progress %s / %s', (partsCount, presetCount, expected) => {
      expect(dashboardCounterProgress({ partsCount, presetCount } as TelemetryData)).toBe(expected);
    });
  it('uses the Korean day across midnight', () => {
    expect(dashboardDay(Date.parse('2026-12-01T14:59:59Z'))).toBe('2026-12-01');
    expect(dashboardDay(Date.parse('2026-12-01T15:00:00Z'))).toBe('2026-12-02');
  });
  it('renders saved production independently from the current CNC count', () => {
    const html = renderToStaticMarkup(<MachineStatusCard machine={machine} production={dashboardProductionByMachine(data)['MC-001']} />);
    expect(html).toContain('오늘 생산'); expect(html).toContain('128');
    expect(html).toContain('64%'); expect(html).toContain('320'); expect(html).toContain('500');
    expect(html).toContain('O4592'); expect(html).toContain('현재 CNC 코멘트');
    expect(html).toContain('추정·보정 포함');
  });
  it('labels a live-program fallback without presenting it as a completed product', () => {
    const html = renderToStaticMarkup(<MachineStatusCard machine={machine} />);
    expect(html).not.toContain('128');
    expect(html).toContain('현재 CNC 코멘트');
  });
  it('retains last results with a visible refresh warning', () => {
    const html = renderToStaticMarkup(<DashboardProductionSummary data={data} stats={{ running: 1, total: 3, idle: 1, alarm: 0, offline: 1 }} updatedAt={Date.now()} error />);
    expect(html).toContain('갱신 확인 중'); expect(html).toContain('1/3');
    expect(html).not.toContain('128'); expect(html.replace(/<[^>]+>/g, '')).toContain('2시간 24분');
  });
  it('renders layout production inside the existing geometry without changing layout settings', () => {
    const layout = { ...useLayoutStore.getState().layout, items: [{ id: 'm', type: 'machine' as const, machineId: 'MC-001', label: '설비', x: 40, y: 40, width: 160, height: 120, rotation: 0 }] };
    useLayoutStore.setState({ layout, isEditMode: false });
    const html = renderToStaticMarkup(<FactoryView machines={[machine]} selectedMachineId={null} onSelectMachine={() => {}} productionByMachine={dashboardProductionByMachine(data)} />);
    expect(html).toContain('오늘 128개'); expect(useLayoutStore.getState().layout).toBe(layout);
  });
  it('exports a read-only preview using actual dashboard components', async () => {
    const fs = await import('node:fs');
    const assets = fs.readdirSync('packages/web/dist/assets');
    const css = assets.find(name => name.endsWith('.css'));
    const map = dashboardProductionByMachine(data);
    const machines = [machine, { ...machine, id: 'm2', machineId: 'MC-002', name: '2호기 (SR-20J2B)', realtime: { status: 'offline' as const } }, { ...machine, id: 'm3', machineId: 'MC-003', name: '3호기 (SR-20J2B)', realtime: { ...machine.realtime!, telemetry: { ...machine.realtime!.telemetry!, runState: 2 } } }];
    const body = renderToStaticMarkup(<div className="p-4 sm:p-6 max-w-7xl mx-auto"><h1 className="text-2xl font-semibold text-white mb-5">대시보드 · 분리 시험</h1><DashboardProductionSummary data={data} stats={{ running: 1, total: 3, idle: 1, alarm: 0, offline: 1 }} updatedAt={Date.now()} error={false} /><CardView machines={machines} onSelectMachine={() => {}} productionByMachine={map} /><div className="mt-5 h-[600px]"><FactoryView machines={machines} selectedMachineId="MC-001" onSelectMachine={() => {}} productionByMachine={map} /></div></div>);
    fs.mkdirSync('output/dashboard-production', { recursive: true });
    fs.writeFileSync('output/dashboard-production/preview.html', `<!doctype html><html lang="ko" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/@fs/C:/Star-WebCNC/packages/web/dist/assets/${css}"></head><body class="bg-gray-900">${body}</body></html>`);
  });
});
