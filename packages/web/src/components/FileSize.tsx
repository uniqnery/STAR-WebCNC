// 파일 크기 표시 — 1 KB 미만은 바이트(쉼표), 그 이상은 KB·MB. 단위는 작고 옅게 써서 숫자와 구분한다.
const UNIT = 'ml-1 text-[0.85em] font-normal text-slate-400';

export function fileSizeParts(bytes: number): [string, string] {
  if (bytes < 1024) return [bytes.toLocaleString('en-US'), 'B'];
  if (bytes < 1024 * 1024) return [(bytes / 1024).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }), 'KB'];
  return [(bytes / (1024 * 1024)).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }), 'MB'];
}

export function FileSize({ bytes, empty = '--' }: { bytes?: number | null; empty?: string }) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return <>{empty}</>;
  const [value, unit] = fileSizeParts(bytes);
  return <span className="tabular-nums">{value}<span className={UNIT}>{unit}</span></span>;
}
