import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { groupProductionItems } from '../../web/src/lib/productionItems';
import type { ProductRun, PopData } from '../../web/src/lib/popData';
import { MachineRunTimeline } from '../../web/src/components/pop/MachineProductionOverview';
import { productionPeriod } from '../src/routes/production';

const item = (machineId: string, programNo: string, productCode?: string): ProductRun => ({
  machineId, programNo, productCode, productionName: '샤프트 A', runKey: machineId + programNo,
  partsCount: 10, firstAt: '', lastAt: '', countQuality: 'confirmed', commentSource: 'program', contextStatus: 'matched',
});

it('groups a verified product across machines without grouping unrelated unregistered programs', () => {
  const products = [item('MC-1', 'O0010', 'A'), item('MC-2', 'O0020', 'A'), item('MC-3', 'O0010'), item('MC-4', 'O0010')];
  const rows = groupProductionItems(products);
  expect(rows[0]).toMatchObject({ code: 'A', quantity: 20, machines: new Set(['MC-1', 'MC-2']) });
  expect(rows.filter(row => !row.code)).toHaveLength(2);
});

it('starts rolling windows at Korean midnight and includes only elapsed time today', () => {
  const now = new Date('2026-12-11T05:00:00Z');
  expect(productionPeriod('last7', now).toISOString()).toBe('2026-12-04T15:00:00.000Z');
  expect(productionPeriod('last30', now).toISOString()).toBe('2026-11-11T15:00:00.000Z');
  const start = new Date('2026-12-10T15:00:00Z').toISOString();
  const data: PopData = { stats: [], chart: [], recent: [], products: [], mesEnabled: false, periodStart: start,
    periodEnd: now.toISOString(), states: [{ machineCode: 'MC-1', running: 25200, idle: 19800, alarm_stop: 3600, offline: 0, unknown: 1800 }],
    timeline: [{ machineCode: 'MC-1', state: 'running', startAt: start, endAt: '2026-12-10T22:00:00Z' }] };
  const html = renderToStaticMarkup(createElement(MachineRunTimeline, { data, machineId: 'MC-1' }));
  expect(html).toContain('14시간');
  expect(html).toContain('50.0%');
  expect(html).toContain('기록 없음');
  expect(html).toContain('오프라인');
});
