import type { Request, RequestHandler } from 'express';
import { prisma } from './prisma';
import { REDIS_KEYS, redisService } from './redis';
import { serialDataWrite } from './serialDataWrite';

type Editor = { userId: string; sessionId: string; displayName: string };
const ttlSeconds = 180;
const key = (machineId: string) => `scheduler:editor:${machineId}`;
export const serializeSchedulerEdit = <T>(machineId: string, work: () => Promise<T>) =>
  serialDataWrite(key(machineId), work);
export const getSchedulerEditor = (machineId: string) => redisService.get<Editor>(key(machineId));

export function ownsSchedulerEdit(req: Request, editor: Editor | null): boolean {
  return !!editor && editor.userId === req.user?.id && editor.sessionId === req.get('X-Scheduler-Edit-Session');
}

export async function renewSchedulerEdit(machineId: string, editor: Editor): Promise<void> {
  await redisService.set(key(machineId), editor, ttlSeconds);
}

export async function startSchedulerEdit(req: Request, machineId: string): Promise<Editor | null> {
  const sessionId = req.get('X-Scheduler-Edit-Session');
  if (!sessionId || !/^[a-f0-9-]{36}$/i.test(sessionId) || !req.user) return null;
  const editor = { userId: req.user.id, sessionId, displayName: req.user.displayName || req.user.username };
  return await redisService.setNX(key(machineId), editor, ttlSeconds) ? editor : null;
}

export const releaseSchedulerEdit = (machineId: string) => redisService.del(key(machineId));

export function withSchedulerEdit(
  resolveMachine: (req: Request) => string | undefined | Promise<string | undefined>,
  handler: RequestHandler,
  optional = false,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const machineId = await resolveMachine(req);
      if (!machineId) {
        if (optional) await handler(req, res, next);
        else res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '편집할 설비를 찾을 수 없습니다.' } });
        return;
      }
      await serializeSchedulerEdit(machineId, async () => {
        const editor = await getSchedulerEditor(machineId);
        if (!editor || !ownsSchedulerEdit(req, editor)) {
          res.status(409).json({ success: false, error: { code: 'SCHEDULER_EDIT_REQUIRED',
            message: editor ? `${editor.displayName}님이 편집 중입니다.` : '스케줄러에서 편집 시작을 눌러 주세요.' } });
          return;
        }
        await renewSchedulerEdit(machineId, editor);
        await handler(req, res, next);
      });
    } catch (error) { next(error); }
  };
}

export async function getRunningSchedulerRow(machineId: string, machineDbId: string) {
  if (await redisService.get(REDIS_KEYS.SCHEDULER_STATE(machineId)) !== 'RUNNING') return null;
  return prisma.schedulerRow.findFirst({
    where: { machineDbId, status: { in: ['RUNNING', 'PAUSED', 'PENDING'] } },
    orderBy: { order: 'asc' },
    select: { id: true, mainProgramNo: true, subProgramNo: true },
  });
}
