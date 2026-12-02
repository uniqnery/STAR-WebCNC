import { createHash, timingSafeEqual } from 'node:crypto';

// The plaintext HQ credential is never stored in the server or returned to clients.
export function verifyHqRegistrationCode(input: unknown, hash: unknown): boolean {
  if (typeof input !== 'string' || input.length > 80 || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;
  const code = input.replace(/[-\s]/g, '').toUpperCase();
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(code)) return false;
  return timingSafeEqual(createHash('sha256').update(code).digest(), Buffer.from(hash, 'hex'));
}
