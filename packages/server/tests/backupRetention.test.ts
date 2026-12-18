import { describe, expect, it } from 'vitest';
import { expectedDurationMs, retentionPlan, retentionPolicyFromEnv, type RetentionRecord } from '../src/lib/backupRetention';

const day = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-18T00:00:00Z');
const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * day);
const record = (id: string, daysAgo: number, extra: Partial<RetentionRecord> = {}): RetentionRecord =>
  ({ id, machineId: 'MC-001', type: 'FULL', status: 'COMPLETED', createdAt: at(daysAgo), ...extra });

describe('backup retention', () => {
  const policy = { days: 30, keepLatest: 3 };

  it('keeps the newest three per machine and type and expires older ones after 30 days', () => {
    const plan = retentionPlan([record('a', 1), record('b', 40), record('c', 50), record('d', 60), record('e', 10)], now, policy);
    expect(['a', 'e', 'b'].map((id) => plan.get(id)?.kept)).toEqual([true, true, true]);
    expect(plan.get('b')?.expiresAt).toBeNull();
    expect(plan.get('c')).toMatchObject({ kept: false, expired: true });
    expect(plan.get('d')?.expired).toBe(true);
  });

  it('counts machines and types separately and gives younger records an expiry date', () => {
    const records = [record('a', 1), record('b', 2), record('c', 3), record('d', 5), record('x', 50, { machineId: 'MC-003' }), record('y', 50, { type: 'PMC' })];
    const plan = retentionPlan(records, now, policy);
    expect(plan.get('d')).toMatchObject({ kept: false, expired: false });
    expect(plan.get('d')?.expiresAt?.toISOString()).toBe(new Date(at(5).getTime() + 30 * day).toISOString());
    expect(plan.get('x')?.kept).toBe(true);
    expect(plan.get('y')?.kept).toBe(true);
  });

  it('never keeps failed records and never expires running ones', () => {
    const plan = retentionPlan([record('f', 31, { status: 'FAILED' }), record('p', 90, { status: 'PENDING' })], now, policy);
    expect(plan.get('f')).toMatchObject({ kept: false, expired: true });
    expect(plan.get('p')).toMatchObject({ expiresAt: null, expired: false });
  });

  it('reads the policy from the environment with safe defaults', () => {
    expect(retentionPolicyFromEnv({})).toEqual({ days: 30, keepLatest: 3 });
    expect(retentionPolicyFromEnv({ BACKUP_RETENTION_DAYS: '7', BACKUP_KEEP_LATEST: 'x' })).toEqual({ days: 7, keepLatest: 3 });
  });

  it('estimates duration from the median of recent finished backups of the same kind', () => {
    const done = (id: string, daysAgo: number, seconds: number, extra: Partial<RetentionRecord> = {}) =>
      record(id, daysAgo, { completedAt: new Date(at(daysAgo).getTime() + seconds * 1000), ...extra });
    const records = [done('a', 1, 40), done('b', 2, 60), done('c', 3, 50), done('d', 4, 900, { type: 'PMC' }), record('e', 5, { status: 'FAILED' })];
    expect(expectedDurationMs(records, 'MC-001', 'FULL')).toBe(50_000);
    expect(expectedDurationMs(records, 'MC-002', 'FULL')).toBeNull();
  });
});
