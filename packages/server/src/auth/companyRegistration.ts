import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

// Public bootstrap code for ordinary USER registration only; never grants HQ/ADMIN rights.
export const INITIAL_OPERATOR_CODE = 'STP-START-2026';

export async function initializeCompanyRegistration(db: PrismaClient): Promise<'created' | 'recovered' | 'preserved'> {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(183640, 104)`;
    const row = await tx.globalSetting.findUnique({ where: { key: 'registration.operatorCode' } });
    if (!row) {
      await tx.globalSetting.create({ data: { key: 'registration.operatorCode', value: INITIAL_OPERATOR_CODE } });
      return 'created';
    }
    // Recover only the old, untouched installer default before any company account exists.
    // Any company user (even inactive/deleted), editor marker or custom value blocks this recovery.
    if (row.updatedBy || !/^[a-f0-9]{16}$/.test(row.value as string)
      || await tx.user.count({ where: { role: { not: 'HQ_ENGINEER' } } }) !== 0) return 'preserved';
    await tx.globalSetting.update({ where: { key: 'registration.operatorCode' }, data: { value: INITIAL_OPERATOR_CODE } });
    await tx.globalSetting.upsert({ where: { key: 'registration.bootstrapRecovery' }, update: {},
      create: { key: 'registration.bootstrapRecovery', value: JSON.stringify({ at: new Date().toISOString(), reason: 'untouched-legacy-default-with-no-company-accounts', previousCodeSha256: createHash('sha256').update(row.value as string).digest('hex') }) } });
    return 'recovered';
  });
}
