import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../web/src/stores/layoutStore', async importOriginal => {
  const actual = await importOriginal<typeof import('../../web/src/stores/layoutStore')>();
  // SSR normally uses Zustand's initial snapshot. Read the seeded fixture instead.
  const hook = Object.assign(() => actual.useLayoutStore.getState(), actual.useLayoutStore);
  return { ...actual, useLayoutStore: hook };
});
import { FactoryView } from '../../web/src/components/FactoryView';
import { useLayoutStore } from '../../web/src/stores/layoutStore';
import type { Machine } from '../../web/src/stores/machineStore';
it('renders the saved machine name over an old layout label and retains an ordinary memo', () => {
  const layout = { ...useLayoutStore.getState().layout, items: [
    { id: 'm', type: 'machine' as const, machineId: 'MC-001', label: '1호기 SB-20RII', x: 30, y: 30, width: 100, height: 80, rotation: 0 },
    { id: 'memo', type: 'rect' as const, label: '사용자 메모', x: 140, y: 30, width: 100, height: 80, rotation: 0 },
  ] };
  useLayoutStore.setState({ layout });
  const markup = renderToStaticMarkup(<FactoryView machines={[{ machineId: 'MC-001', name: '1호기 (SR-20R4A)' } as Machine]} onSelectMachine={() => {}} selectedMachineId={null} />);
  expect(markup).toContain('1호기 (SR-20R4A)');
  expect(markup).not.toContain('1호기 SB-20RII');
  expect(markup).toContain('사용자 메모');
  expect(useLayoutStore.getState().layout).toBe(layout);
});
it('retains the stored label when the linked machine is unavailable', () => {
  useLayoutStore.setState({ layout: { ...useLayoutStore.getState().layout, items: [
    { id: 'm', type: 'machine', machineId: 'MC-001', label: '1호기 SB-20RII', x: 30, y: 30, width: 100, height: 80, rotation: 0 },
  ] } });
  const markup = renderToStaticMarkup(<FactoryView machines={[]} onSelectMachine={() => {}} selectedMachineId={null} />);
  expect(markup).toContain('1호기 SB-20RII');
});
