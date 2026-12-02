import type { PopData } from './popData';
import type { TelemetryData } from '../stores/machineStore';

export interface DashboardProduction {
  totalParts: number;
  estimatedParts: number;
  correctedParts: number;
  recentName: string;
  recentProgram: string;
}

export function dashboardProductionByMachine(data: PopData | null): Record<string, DashboardProduction> {
  if (!data) return {};
  const result: Record<string, DashboardProduction> = {};
  for (const stat of data.stats) {
    const recent = data.products.filter(p => p.machineId === stat.machineId)
      .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))[0];
    result[stat.machineId] = {
      totalParts: stat.totalParts, estimatedParts: stat.estimatedParts ?? 0, correctedParts: stat.correctedParts ?? 0,
      recentName: recent?.productionName?.trim() || '', recentProgram: recent?.programNo || '',
    };
  }
  return result;
}

export function dashboardCounterProgress(telemetry?: TelemetryData) {
  const count = telemetry?.partsCount, preset = telemetry?.presetCount;
  if (count == null || preset == null || !Number.isFinite(count) || !Number.isFinite(preset) || count < 0 || preset <= 0) return null;
  return Math.min(100, Math.max(0, count / preset * 100));
}

export const dashboardInteger = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : Math.trunc(value).toLocaleString('ko-KR');

export const dashboardDay = (at: number) => new Date(at + 9 * 3600000).toISOString().slice(0, 10);
