import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { verifyHqRegistrationCode } from '../src/auth/registrationCode';
const code = 'ABCDEFGH2345';
const hash = createHash('sha256').update(code).digest('hex');
describe('HQ registration verifier', () => {
  it('accepts 12 continuous characters and normalizes manual input', () => {
    expect(verifyHqRegistrationCode(code, hash)).toBe(true);
    expect(verifyHqRegistrationCode(' abcd-efgh-2345 ', hash)).toBe(true);
  });
  it('fails closed for missing verifier, wrong codes and non-string inputs', () => {
    for (const input of [undefined, null, {}, 123, '', 'ABCDEFGH2346', code.repeat(8), 'ABCDEFGH2340']) expect(verifyHqRegistrationCode(input, hash)).toBe(false);
    for (const value of [undefined, '', {}, 'x'.repeat(64), hash.slice(1)]) expect(verifyHqRegistrationCode(code, value)).toBe(false);
  });
});
