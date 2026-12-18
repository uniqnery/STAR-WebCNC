// Backup retention: downloadable backups expire RETENTION days after creation, except the newest KEEP_LATEST
// per machine and backup type, which stay until a newer backup pushes them out. Failed records expire the same way.
// Pending records never expire here; stale ones are failed instead (their upload token is gone or the agent never answered).

export interface RetentionRecord {
  id: string;
  machineId: string;
  type: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  createdAt: Date;
  completedAt?: Date;
}

export interface RetentionPolicy {
  days: number;
  keepLatest: number;
}

export interface RetentionState {
  /** null = kept regardless of age (newest per machine/type) or still running. */
  expiresAt: Date | null;
  kept: boolean;
  expired: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function retentionPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): RetentionPolicy {
  return {
    days: positiveInt(env.BACKUP_RETENTION_DAYS, 30),
    keepLatest: positiveInt(env.BACKUP_KEEP_LATEST, 3),
  };
}

export const isDownloadable = (status: RetentionRecord['status']) => status === 'COMPLETED' || status === 'PARTIAL';

export function retentionPlan(records: RetentionRecord[], now: Date, policy: RetentionPolicy): Map<string, RetentionState> {
  const plan = new Map<string, RetentionState>();
  const rank = new Map<string, number>();
  const newestFirst = [...records].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  for (const record of newestFirst) {
    if (record.status === 'PENDING' || record.status === 'IN_PROGRESS') {
      plan.set(record.id, { expiresAt: null, kept: false, expired: false });
      continue;
    }
    let kept = false;
    if (isDownloadable(record.status)) {
      const key = `${record.machineId}\u0000${record.type}`;
      const position = rank.get(key) ?? 0;
      rank.set(key, position + 1);
      kept = position < policy.keepLatest;
    }
    const expiresAt = kept ? null : new Date(record.createdAt.getTime() + policy.days * DAY_MS);
    plan.set(record.id, { expiresAt, kept, expired: expiresAt !== null && expiresAt.getTime() <= now.getTime() });
  }
  return plan;
}

/** Median of the latest five finished durations of the same machine and type, for the progress estimate. */
export function expectedDurationMs(records: RetentionRecord[], machineId: string, type: string): number | null {
  const durations = records
    .filter((r) => r.machineId === machineId && r.type === type && isDownloadable(r.status) && r.completedAt)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 5)
    .map((r) => r.completedAt!.getTime() - r.createdAt.getTime())
    .filter((ms) => ms > 0 && ms < 2 * 60 * 60 * 1000)
    .sort((a, b) => a - b);
  if (durations.length === 0) return null;
  return durations[Math.floor(durations.length / 2)];
}
