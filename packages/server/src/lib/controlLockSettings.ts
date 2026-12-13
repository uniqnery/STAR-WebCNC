import { prisma } from './prisma';

export const CONTROL_LOCK_DURATION_KEY = 'controlLock.durationMinutes';

export function isControlLockDuration(value: unknown): value is number {
  return value === 1 || value === 3 || value === 5 || value === 10;
}

export async function getControlLockDuration(): Promise<number> {
  const row = await prisma.globalSetting.findUnique({ where: { key: CONTROL_LOCK_DURATION_KEY } });
  return isControlLockDuration(row?.value) ? row.value : 5;
}
