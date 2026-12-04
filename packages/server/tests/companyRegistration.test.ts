import { it, expect, vi } from 'vitest';
import { INITIAL_OPERATOR_CODE, initializeCompanyRegistration } from '../src/auth/companyRegistration';

function database(value: string | null = null, updatedBy: string | null = null, companyAccounts = 0) {
  const tx = { $executeRaw: vi.fn().mockResolvedValue(1), globalSetting: {
    findUnique: vi.fn().mockResolvedValue(value === null ? null : { value, updatedBy }),
    create: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}), upsert: vi.fn().mockResolvedValue({}),
  }, user: { count: vi.fn().mockResolvedValue(companyAccounts) } };
  return { tx, db: { $transaction: async (callback: any) => callback(tx) } as any };
}
it('creates the fixed ordinary-user initial code only when absent', async () => {
  expect(INITIAL_OPERATOR_CODE).toBe('ADMIN-0000');
  const { db, tx } = database();
  expect(await initializeCompanyRegistration(db)).toBe('created');
  expect(tx.globalSetting.create).toHaveBeenCalledWith({ data: { key: 'registration.operatorCode', value: INITIAL_OPERATOR_CODE } });
  expect(tx.user.count).not.toHaveBeenCalled();
});
it('recovers an untouched legacy installer code only with zero company accounts', async () => {
  const { db, tx } = database('0123456789abcdef');
  expect(await initializeCompanyRegistration(db)).toBe('recovered');
  expect(tx.user.count).toHaveBeenCalledWith({ where: { role: { not: 'HQ_ENGINEER' } } });
  expect(tx.globalSetting.update).toHaveBeenCalledWith({ where: { key: 'registration.operatorCode' }, data: { value: INITIAL_OPERATOR_CODE } });
  expect(JSON.stringify(tx.globalSetting.upsert.mock.calls)).not.toContain('0123456789abcdef');
  expect(JSON.stringify(tx.globalSetting.upsert.mock.calls)).toContain('previousCodeSha256');
});
it.each([
  ['custom-company-code', null, 0], ['0123456789abcdef', 'representative', 0], ['0123456789abcdef', null, 1],
  [INITIAL_OPERATOR_CODE, null, 0], ['STP-START-2026', null, 0], ['', null, 0], ['ABCDEF0123456789', null, 0],
])('preserves existing code %s / editor %s / company users %s', async (value, editor, accounts) => {
  const { db, tx } = database(value as string, editor as string | null, accounts as number);
  expect(await initializeCompanyRegistration(db)).toBe('preserved');
  expect(tx.globalSetting.update).not.toHaveBeenCalled(); expect(tx.globalSetting.create).not.toHaveBeenCalled();
});
it('does not report success or continue when recovery recording fails', async () => {
  const { db, tx } = database('0123456789abcdef'); tx.globalSetting.upsert.mockRejectedValue(Error('disk/db error'));
  await expect(initializeCompanyRegistration(db)).rejects.toThrow('disk/db error');
});
