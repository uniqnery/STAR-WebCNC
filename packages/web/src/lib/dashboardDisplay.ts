import type { TelemetryData } from '../stores/machineStore';

// The main (selected) program stays the product program in MDI/JOG/HANDLE, where programNo is the MDI program.
// Fall back to the running program when an older Agent does not send mainProgramNo.
export function dashboardPrograms(telemetry?: TelemetryData) {
  const entry = (path: TelemetryData['path1'], running = '') => {
    const main = path?.mainProgramNo?.trim();
    if (main) return { number: main, comment: path?.mainProgramComment?.trim() ?? '' };
    const number = running || path?.programNo || '';
    return { number, comment: number && path?.programNo === number ? path.programComment?.trim() ?? '' : '' };
  };
  return [
    { label: 'Path1', ...entry(telemetry?.path1, telemetry?.programNo ?? '') },
    { label: 'Path2', ...entry(telemetry?.path2) },
  ];
}
