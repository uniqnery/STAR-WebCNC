import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@prisma/client';
import type { RefreshTokenPayload } from '../types';
import { config } from '../config';
import { generateRefreshToken } from './jwt';

// A short retry window recovers lost responses without extending a token's lifetime.
export const REFRESH_RETRY_WINDOW_MS = 60_000;
export class RefreshSessionError extends Error {
  constructor(public code: string, public status = 401) { super(code); }
}
const nextJti = (jti: string) => createHmac('sha256', config.jwt.refreshSecret).update('refresh-successor:v1:' + jti).digest('hex');
const fail = (code = 'INVALID_REFRESH_TOKEN'): never => { throw new RefreshSessionError(code); };

type SessionRow = { userId: string; jti: string; createdAt: Date; expiresAt: Date; revokedAt: Date | null; revokeReason: string | null };
function sign(row: SessionRow, payload: RefreshTokenPayload) {
  return jwt.sign({ sub: row.userId, jti: row.jti, rememberMe: payload.rememberMe !== false, authVersion: payload.authVersion ?? 0,
    iat: Math.floor(row.createdAt.getTime() / 1000), exp: Math.floor(row.expiresAt.getTime() / 1000) }, config.jwt.refreshSecret);
}

export async function rotateRefreshSession(db: PrismaClient, payload: RefreshTokenPayload) {
  return db.$transaction(async tx => {
    // Serializes rotation/logout across processes and against account/password changes.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${payload.sub} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: payload.sub } });
    if (!user) return fail();
    if ((payload.authVersion ?? 0) !== (user.authVersion ?? 0)) return fail('SESSION_REVOKED');
    if (!user.isActive || !user.isApproved) throw new RefreshSessionError('ACCOUNT_DISABLED', 403);
    const now = new Date();
    let row = await tx.refreshToken.findUnique({ where: { jti: payload.jti } });
    if (!row || row.userId !== user.id || row.expiresAt <= now) return fail();
    if (row.revokedAt) {
      if (row.revokeReason !== 'ROTATED' || now.getTime() - row.revokedAt.getTime() > REFRESH_RETRY_WINDOW_MS) return fail();
      // All duplicates converge on the same committed successor, including after restart.
      for (let depth = 0; depth < 32; depth++) {
        row = await tx.refreshToken.findUnique({ where: { jti: nextJti(row.jti) } });
        if (!row || row.userId !== user.id || row.expiresAt <= now) return fail();
        if (!row.revokedAt) return { user, token: sign(row, payload), expiresAt: row.expiresAt };
        if (row.revokeReason !== 'ROTATED') return fail();
      }
      return fail();
    }
    const issued = generateRefreshToken(user.id, payload.rememberMe !== false, user.authVersion);
    const successor = await tx.refreshToken.create({ data: { userId: user.id, jti: nextJti(row.jti), createdAt: now, expiresAt: issued.expiresAt } });
    await tx.refreshToken.update({ where: { jti: row.jti }, data: { revokedAt: now, revokeReason: 'ROTATED' } });
    return { user, token: sign(successor, payload), expiresAt: successor.expiresAt };
  }, { maxWait: 10000, timeout: 10000 });
}

export async function revokeRefreshSession(db: PrismaClient, payload: RefreshTokenPayload) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${payload.sub} FOR UPDATE`;
    let row = await tx.refreshToken.findUnique({ where: { jti: payload.jti } });
    for (let depth = 0; row && row.userId === payload.sub && depth < 32; depth++) {
      if (!row.revokedAt) { await tx.refreshToken.update({ where: { jti: row.jti }, data: { revokedAt: new Date(), revokeReason: 'LOGOUT' } }); return; }
      if (row.revokeReason !== 'ROTATED') return;
      row = await tx.refreshToken.findUnique({ where: { jti: nextJti(row.jti) } });
    }
  }, { maxWait: 10000, timeout: 10000 });
}
