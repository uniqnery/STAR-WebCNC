import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';

const prefix = 'account.lastActivity.';

export async function recordAccountActivity(userId: string) {
  await prisma.$executeRaw`
    INSERT INTO global_settings (id, key, value, updated_at)
    VALUES (${randomUUID()}, ${prefix + userId}, 'true'::jsonb, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    ON CONFLICT (key) DO UPDATE SET updated_at = EXCLUDED.updated_at
    WHERE global_settings.updated_at < EXCLUDED.updated_at - interval '1 minute'
  `;
}

export async function accountActivityTimes(ids: string[]) {
  if (!ids.length) return new Map<string, Date | null>();
  const rows = await prisma.$queryRaw<{ id: string; lastActivityAt: Date | null }[]>(Prisma.sql`
    SELECT u.id, GREATEST(u.last_login_at, activity.updated_at,
      (SELECT MAX(t.created_at) FROM refresh_tokens t WHERE t.user_id = u.id),
      (SELECT MAX(h.created_at) FROM user_activity_histories h WHERE h.actor_user_id = u.id),
      (SELECT MAX(a.created_at) FROM audit_logs a WHERE a.user_id = u.id AND a.result = 'success'
        AND (a.action LIKE 'command.%' OR a.action LIKE 'scheduler.%' OR a.action LIKE 'control.%'))
    ) AS "lastActivityAt"
    FROM users u
    LEFT JOIN global_settings activity ON activity.key = ${prefix} || u.id
    WHERE u.id IN (${Prisma.join(ids)})
  `);
  return new Map(rows.map(row => [row.id, row.lastActivityAt]));
}

type AccountOrder = { role: string; isRepresentative: boolean; createdAt: Date; lastActivityAt: Date | null; id: string };

export function compareAccountActivity(a: AccountOrder, b: AccountOrder) {
  const rank = (account: AccountOrder) => account.role === 'HQ_ENGINEER' ? 0
    : account.isRepresentative ? 1 : account.role === 'ADMIN' ? 2 : 3;
  const time = (account: AccountOrder) => account.lastActivityAt?.getTime() ?? -Infinity;
  return rank(a) - rank(b) || time(b) - time(a) ||
    b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id);
}
