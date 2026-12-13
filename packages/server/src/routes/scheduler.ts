import { getRunningSchedulerRow, getSchedulerEditor, ownsSchedulerEdit, releaseSchedulerEdit, renewSchedulerEdit, serializeSchedulerEdit, startSchedulerEdit, withSchedulerEdit } from '../lib/schedulerEdit';
import { remoteInterlockFailure } from '../lib/remoteInterlock';
// Scheduler Routes — SchedulerRow 기반 API
// Agent가 count authority를 보유하고 Server는 보고값을 동기화한다.

import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { mqttService, TOPICS } from '../lib/mqtt';
import { redisService, REDIS_KEYS } from '../lib/redis';
import { wsService } from '../lib/websocket';
import { buildProgramTransferManifest, formatProgramNo, normalizeProgramNo, resolveProgramRepositoryPath1 } from '../lib/programRepository';
import { isProgram9000, isProgram9000OperationBlocked } from '../lib/programProtection';

const router = Router();
router.use(authenticate);

// ─── 헬퍼 ────────────────────────────────────────────────────────────────────

function rowToDto(row: {
  id: string;
  machineDbId: string;
  order: number;
  mainProgramNo: string;
  subProgramNo: string | null;
  mainProgramComment: string | null;
  productionComment?: string | null;
  mainProgramSha256: string | null;
  preset: number;
  count: number;
  status: string;
  lastError: string | null;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  createdBy: string;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}, machineId: string) {
  return {
    id: row.id,
    machineId,
    order: row.order,
    mainProgramNo: row.mainProgramNo,
    subProgramNo: row.subProgramNo ?? undefined,
    mainProgramComment: row.mainProgramComment ?? undefined,
    productionComment: row.productionComment ?? undefined,
    mainProgramSha256: row.mainProgramSha256 ?? undefined,
    preset: row.preset,
    count: row.count,
    status: row.status,
    lastError: row.lastError ?? undefined,
    lastErrorCode: row.lastErrorCode ?? undefined,
    lastErrorAt: row.lastErrorAt?.toISOString(),
    createdBy: row.createdBy,
    startedAt: row.startedAt?.toISOString(),
    completedAt: row.completedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getMachineByMachineId(machineId: string) {
  return prisma.machine.findUnique({ where: { machineId } });
}

async function syncRedisRows(machineId: string) {
  const machine = await getMachineByMachineId(machineId);
  if (!machine) return;
  const rows = await prisma.schedulerRow.findMany({
    where: { machineDbId: machine.id },
    orderBy: { order: 'asc' },
  });
  await redisService.set(REDIS_KEYS.SCHEDULER_ROWS(machineId), rows.map(r => rowToDto(r, machineId)));
}

async function broadcastSchedulerRows(machineId: string, machineDbId: string) {
  await syncRedisRows(machineId);
  const rows = await prisma.schedulerRow.findMany({
    where: { machineDbId },
    orderBy: { order: 'asc' },
  });
  const rowDtos = rows.map((row) => rowToDto(row, machineId));
  wsService.sendSchedulerUpdate(machineId, rowDtos);
  return rowDtos;
}

async function publishQueueUpdate(
  machineId: string,
  rows: ReturnType<typeof rowToDto>[],
  transferPrograms: Awaited<ReturnType<typeof buildProgramTransferManifest>>[],
) {
  const state = await redisService.get<string>(REDIS_KEYS.SCHEDULER_STATE(machineId)) ?? 'IDLE';
  if (state !== 'RUNNING' && state !== 'PAUSED') return;
  await mqttService.publish(TOPICS.SERVER_SCHEDULER(machineId), {
    timestamp: new Date().toISOString(),
    type: 'QUEUE_UPDATE',
    rows,
    transferPrograms,
    dncPrograms: transferPrograms,
  });
}

// ─── GET /rows?machineId= ────────────────────────────────────────────────────

const editMachineFromBody = (req: Request) => typeof req.body?.machineId === 'string' ? req.body.machineId : undefined;
const editMachineFromQuery = (req: Request) => typeof req.query.machineId === 'string' ? req.query.machineId : undefined;
const editMachineFromRow = async (req: Request) =>
  (await prisma.schedulerRow.findUnique({ where: { id: req.params.id }, select: { machine: { select: { machineId: true } } } }))?.machine.machineId;

router.post('/edit-session', requireRole('ADMIN', 'HQ_ENGINEER'), async (req, res, next) => {
  try {
    const machineId = editMachineFromBody(req);
    if (!machineId || !await getMachineByMachineId(machineId)) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '편집할 설비를 찾을 수 없습니다.' } });
    }
    const action = req.body.action;
    if (!['start', 'renew', 'finish'].includes(action)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_ACTION', message: '유효하지 않은 편집 요청입니다.' } });
    }
    return await serializeSchedulerEdit(machineId, async () => {
      const editor = await getSchedulerEditor(machineId);
      if (editor && ownsSchedulerEdit(req, editor)) {
        if (action === 'finish') await releaseSchedulerEdit(machineId);
        else await renewSchedulerEdit(machineId, editor);
        return res.json({ success: true });
      }
      if (!editor && action === 'finish') return res.json({ success: true });
      if (!editor && action === 'start' && await startSchedulerEdit(req, machineId)) return res.json({ success: true });
      return res.status(409).json({ success: false, error: { code: 'SCHEDULER_EDIT_CONFLICT',
        message: editor ? `${editor.displayName}님이 편집 중입니다.` : '편집 시간이 만료됐습니다. 다시 시작해 주세요.' } });
    });
  } catch (error) { next(error); }
});

router.get('/rows', async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
    }
    const rows = await prisma.schedulerRow.findMany({
      where: { machineDbId: machine.id },
      orderBy: { order: 'asc' },
    });

    const state = await redisService.get<string>(REDIS_KEYS.SCHEDULER_STATE(machineId)) ?? 'IDLE';

    res.json({
      success: true,
      data: {
        rows: rows.map(r => rowToDto(r, machineId)),
        state,
      },
    });
  } catch (err) {
    console.error('[Scheduler] GET rows error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '목록 조회 실패' } });
  }
});

// ─── POST /rows ──────────────────────────────────────────────────────────────

router.post('/rows', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromBody, async (req: Request, res: Response) => {
  try {
    const { machineId, mainProgramNo, subProgramNo, preset } = req.body as {
      machineId: string;
      mainProgramNo: string;
      subProgramNo?: string;
      preset: number;
    };

    if (!machineId || !preset) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: '필수 항목 누락' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
    }
    // 큐 크기 확인 (template schedulerConfig.maxQueueSize)
    const count = await prisma.schedulerRow.count({ where: { machineDbId: machine.id, status: { in: ['PENDING', 'RUNNING'] } } });
    const template = machine.templateId ? await prisma.template.findUnique({ where: { id: machine.templateId } }) : null;
    const maxQueueSize = (template?.schedulerConfig as Record<string, unknown> | null)?.maxQueueSize as number ?? 15;
    if (count >= maxQueueSize) {
      return res.status(409).json({ success: false, error: { code: 'QUEUE_FULL', message: `큐가 가득 찼습니다 (최대 ${maxQueueSize}개)` } });
    }

    // 다음 순서
    const lastRow = await prisma.schedulerRow.findFirst({
      where: { machineDbId: machine.id },
      orderBy: { order: 'desc' },
    });
    const order = (lastRow?.order ?? 0) + 1;

    const row = await prisma.schedulerRow.create({
      data: {
        machineDbId: machine.id,
        order,
        mainProgramNo,
        subProgramNo: subProgramNo || null,
        preset,
        count: 0,
        status: 'PENDING',
        createdBy: req.user!.displayName || req.user!.username,
      },
    });

    await syncRedisRows(machineId);
    wsService.sendSchedulerUpdate(machineId, (await prisma.schedulerRow.findMany({
      where: { machineDbId: machine.id },
      orderBy: { order: 'asc' },
    })).map(r => rowToDto(r, machineId)));

    res.status(201).json({ success: true, data: rowToDto(row, machineId) });
  } catch (err) {
    console.error('[Scheduler] POST rows error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '행 추가 실패' } });
  }
}));

// ─── POST /rows/batch-register ──────────────────────────────────────────────

router.post('/rows/batch-register', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromBody, async (req: Request, res: Response) => {
  try {
    const { machineId, programNos, subProgramNo, preset } = req.body as {
      machineId?: string;
      programNos?: string[];
      subProgramNo?: string;
      preset?: number;
    };
    if (!machineId || !Array.isArray(programNos) || programNos.length === 0) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: '등록할 프로그램을 선택하세요.' } });
    }

    const normalizedPrograms = programNos.map((programNo) => normalizeProgramNo(programNo));
    if (normalizedPrograms.some((programNo) => !programNo)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_PROGRAM', message: '유효하지 않은 프로그램 번호가 포함되어 있습니다.' } });
    }
    const canonicalPrograms = normalizedPrograms.map((programNo) => formatProgramNo(programNo!));
    const machine = await getMachineByMachineId(machineId);
    if (!machine) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다.' } });
    const programTransferConfig = (machine.programTransferConfig ?? {}) as Record<string, unknown>;
    const mainMode = (programTransferConfig.mainMode as string) ?? (programTransferConfig.executionMode as string) ?? 'memory';
    if (mainMode !== 'transfer' && mainMode !== 'dnc') {
      return res.status(409).json({ success: false, error: { code: 'TRANSFER_MODE_REQUIRED', message: '메인 운전 모드를 파일전송으로 설정한 후 등록하세요.' } });
    }
    const path1 = resolveProgramRepositoryPath1(machineId, programTransferConfig);
    const metadata = await prisma.programRepositoryFile.findMany({
      where: { machineDbId: machine.id, programNo: { in: [...new Set(canonicalPrograms)] } },
    });
    const metadataByProgram = new Map(metadata.map((program) => [program.programNo, program]));
    const missingProgram = canonicalPrograms.find((programNo) => !metadataByProgram.has(programNo));
    if (missingProgram) {
      return res.status(409).json({ success: false, error: { code: 'PROGRAM_REPOSITORY_NOT_FOUND', message: `${missingProgram} 프로그램이 저장소에 없습니다.` } });
    }

    const manifests = await Promise.all(canonicalPrograms.map((programNo, index) =>
      buildProgramTransferManifest(path1, `pending-${index}`, programNo)
    ));
    const pendingCount = await prisma.schedulerRow.count({
      where: { machineDbId: machine.id, status: { in: ['PENDING', 'RUNNING'] } },
    });
    const emptyRows = await prisma.schedulerRow.findMany({
      where: { machineDbId: machine.id, status: 'PENDING', mainProgramNo: '' },
      orderBy: { order: 'asc' },
    });
    const template = machine.templateId ? await prisma.template.findUnique({ where: { id: machine.templateId } }) : null;
    const maxQueueSize = (template?.schedulerConfig as Record<string, unknown> | null)?.maxQueueSize as number ?? 15;
    const newRowCount = Math.max(0, canonicalPrograms.length - emptyRows.length);
    if (pendingCount + newRowCount > maxQueueSize) {
      return res.status(409).json({ success: false, error: { code: 'QUEUE_FULL', message: `선택한 프로그램을 등록하면 최대 큐 ${maxQueueSize}개를 초과합니다.` } });
    }

    const targetPreset = Number.isFinite(preset) && Number(preset) > 0 ? Math.floor(Number(preset)) : 10;
    const targetSubProgram = subProgramNo?.trim() || null;
    const lastRow = await prisma.schedulerRow.findFirst({ where: { machineDbId: machine.id }, orderBy: { order: 'desc' } });
    let nextOrder = (lastRow?.order ?? 0) + 1;
    const changedRows = await prisma.$transaction(async (transaction) => {
      const rows = [];
      for (let index = 0; index < canonicalPrograms.length; index += 1) {
        const programNo = canonicalPrograms[index];
        const item = metadataByProgram.get(programNo)!;
        const manifest = manifests[index];
        const emptyRow = emptyRows[index];
        if (emptyRow) {
          rows.push(await transaction.schedulerRow.update({
            where: { id: emptyRow.id },
            data: {
              mainProgramNo: programNo,
              subProgramNo: targetSubProgram,
              preset: targetPreset,
              count: 0,
              mainProgramComment: item.comment,
              mainProgramSha256: manifest.sha256,
              lastError: null,
              lastErrorCode: null,
              lastErrorAt: null,
            },
          }));
        } else {
          rows.push(await transaction.schedulerRow.create({
            data: {
              machineDbId: machine.id,
              order: nextOrder++,
              mainProgramNo: programNo,
              subProgramNo: targetSubProgram,
              preset: targetPreset,
              count: 0,
              status: 'PENDING',
              mainProgramComment: item.comment,
              mainProgramSha256: manifest.sha256,
              createdBy: req.user!.displayName || req.user!.username,
            },
          }));
        }
      }
      return rows;
    });

    const allRows = await broadcastSchedulerRows(machineId, machine.id);
    const changedIds = new Set(changedRows.map((row) => row.id));
    const changedDtos = allRows.filter((row) => changedIds.has(row.id));
    const queueManifests = changedRows.map((row, index) => ({ ...manifests[index], rowId: row.id }));
    if (((programTransferConfig.subMode as string) === 'transfer' || (programTransferConfig.subMode as string) === 'dnc') && targetSubProgram) {
      queueManifests.push(...await Promise.all(changedRows.map((row) =>
        buildProgramTransferManifest(path1, row.id, targetSubProgram, 2)
      )));
    }
    await publishQueueUpdate(machineId, changedDtos, queueManifests);
    return res.status(201).json({ success: true, data: { rows: changedDtos } });
  } catch (error) {
    console.error('[Scheduler] batch register error:', error);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : '일괄 등록 실패' } });
  }
}));

// ─── POST /rows/:id/resync-program ──────────────────────────────────────────

router.post(['/rows/:id/resync-program', '/rows/:id/resync-dnc'], requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromRow, async (req: Request, res: Response) => {
  try {
    const row = await prisma.schedulerRow.findUnique({ where: { id: req.params.id }, include: { machine: true } });
    if (!row) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '행을 찾을 수 없습니다.' } });
    if (row.status === 'RUNNING' || row.status === 'PAUSED' || (await getRunningSchedulerRow(row.machine.machineId, row.machineDbId))?.id === row.id) {
      return res.status(409).json({ success: false, error: { code: 'INVALID_STATUS', message: '현재 실행 중인 행은 재동기화할 수 없습니다.' } });
    }
    const path1 = resolveProgramRepositoryPath1(row.machine.machineId, (row.machine.programTransferConfig ?? {}) as Record<string, unknown>);
    const manifest = await buildProgramTransferManifest(path1, row.id, row.mainProgramNo);
    const metadata = await prisma.programRepositoryFile.findUnique({
      where: { machineDbId_programNo: { machineDbId: row.machineDbId, programNo: formatProgramNo(normalizeProgramNo(row.mainProgramNo)!) } },
    });
    const updated = await prisma.schedulerRow.update({
      where: { id: row.id },
      data: {
        mainProgramComment: metadata?.comment ?? '',
        mainProgramSha256: manifest.sha256,
        lastError: null,
        lastErrorCode: null,
        lastErrorAt: null,
      },
    });
    const allRows = await broadcastSchedulerRows(row.machine.machineId, row.machineDbId);
    const dto = allRows.find((item) => item.id === updated.id)!;
    await publishQueueUpdate(row.machine.machineId, [dto], [manifest]);
    return res.json({ success: true, data: dto });
  } catch (error) {
    return res.status(409).json({ success: false, error: { code: 'PROGRAM_REPOSITORY_INVALID', message: error instanceof Error ? error.message : '재동기화 실패' } });
  }
}));

// ─── PUT /rows/:id ───────────────────────────────────────────────────────────

router.put('/rows/:id', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromRow, async (req: Request, res: Response) => {
  try {
    const row = await prisma.schedulerRow.findUnique({
      where: { id: req.params.id },
      include: { machine: true },
    });
    if (!row) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '행을 찾을 수 없습니다' } });
    }

    // RUNNING은 수정 불가
    if (row.status === 'RUNNING' || (await getRunningSchedulerRow(row.machine.machineId, row.machineDbId))?.id === row.id) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: '실행 중인 행은 수정할 수 없습니다' } });
    }

    const expectedUpdatedAt = req.body?.expectedUpdatedAt;
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== row.updatedAt.toISOString()) {
      return res.status(409).json({ success: false, error: { code: 'SCHEDULER_ROW_CHANGED', message: '행이 변경됐습니다. 행 입력을 취소하고 최신 내용을 확인해 주세요.' } });
    }
    const { mainProgramNo, subProgramNo, preset, count, productionComment } = req.body as {
      productionComment?: string;
      mainProgramNo?: string;
      subProgramNo?: string | null;
      preset?: number;
      count?: number;
    };
    const updated = await prisma.schedulerRow.update({
      where: { id: row.id, ...(expectedUpdatedAt === undefined ? {} : { updatedAt: row.updatedAt }) },
      data: {
        mainProgramNo: mainProgramNo ?? row.mainProgramNo,
        productionComment: typeof productionComment === 'string' ? productionComment.trim().slice(0, 500) : row.productionComment,
        ...(mainProgramNo !== undefined && mainProgramNo !== row.mainProgramNo
          ? { mainProgramComment: null, mainProgramSha256: null, lastError: null, lastErrorCode: null, lastErrorAt: null }
          : {}),
        subProgramNo: subProgramNo !== undefined ? (subProgramNo || null) : row.subProgramNo,
        preset: preset ?? row.preset,
        count: count !== undefined ? count : row.count,
      },
    });

    const machineId = row.machine.machineId;
    await syncRedisRows(machineId);

    const allRows = await prisma.schedulerRow.findMany({
      where: { machineDbId: row.machineDbId },
      orderBy: { order: 'asc' },
    });
    wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));

    res.json({ success: true, data: rowToDto(updated, machineId) });
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'P2025') {
      return res.status(409).json({ success: false, error: { code: 'SCHEDULER_ROW_CHANGED', message: '행이 변경됐습니다. 행 입력을 취소하고 최신 내용을 확인해 주세요.' } });
    }
    console.error('[Scheduler] PUT rows error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '행 수정 실패' } });
  }
}));

// ─── DELETE /rows/:id ────────────────────────────────────────────────────────

router.delete('/rows/:id', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromRow, async (req: Request, res: Response) => {
  try {
    const row = await prisma.schedulerRow.findUnique({
      where: { id: req.params.id },
      include: { machine: true },
    });
    if (!row) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '행을 찾을 수 없습니다' } });
    }

    if (row.status === 'RUNNING' || row.status === 'PAUSED' || (await getRunningSchedulerRow(row.machine.machineId, row.machineDbId))?.id === row.id) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: '실행 중인 행은 삭제할 수 없습니다' } });
    }

    await prisma.schedulerRow.delete({ where: { id: row.id } });

    const machineId = row.machine.machineId;
    await syncRedisRows(machineId);

    const allRows = await prisma.schedulerRow.findMany({
      where: { machineDbId: row.machineDbId },
      orderBy: { order: 'asc' },
    });
    wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));

    res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] DELETE rows error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '행 삭제 실패' } });
  }
}));

// ─── POST /rows/reorder ──────────────────────────────────────────────────────

router.post('/rows/reorder', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromBody, async (req: Request, res: Response) => {
  try {
    const { machineId, orderedIds } = req.body as { machineId: string; orderedIds: string[] };
    if (!machineId || !Array.isArray(orderedIds)) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: '필수 항목 누락' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다.' } });
    const state = await redisService.get(REDIS_KEYS.SCHEDULER_STATE(machineId));
    if (state === 'RUNNING' || state === 'PAUSED') {
      return res.status(409).json({ success: false, error: { code: 'INVALID_STATE', message: '운전 또는 일시정지 중에는 작업 순서를 바꿀 수 없습니다.' } });
    }
    const uniqueIds = [...new Set(orderedIds)];
    const count = await prisma.schedulerRow.count({ where: { id: { in: uniqueIds }, machineDbId: machine.id } });
    if (count !== orderedIds.length) return res.status(400).json({ success: false, error: { code: 'INVALID_ROWS', message: '이 설비의 유효한 행을 선택해 주세요.' } });
    // RUNNING 행이 있으면 순서 변경 불가
    const runningRow = await prisma.schedulerRow.findFirst({
      where: { id: { in: orderedIds }, machineDbId: machine.id, status: 'RUNNING' },
    });
    if (runningRow) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: '실행 중인 행이 있으면 순서 변경할 수 없습니다' } });
    }

    // 순서 일괄 업데이트
    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.schedulerRow.update({ where: { id, machineDbId: machine.id }, data: { order: index + 1 } })
      )
    );

    await syncRedisRows(machineId);
    if (machine) {
      const allRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id },
        orderBy: { order: 'asc' },
      });
      wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] reorder error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '순서 변경 실패' } });
  }
}));

// ─── POST /start?machineId= ──────────────────────────────────────────────────

router.post('/start', requireRole('ADMIN', 'HQ_ENGINEER'), async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    return await serializeSchedulerEdit(machineId, async () => {
      const machine = await getMachineByMachineId(machineId);
      if (!machine) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
      }

      const lock = await redisService.getControlLock(machineId);
      if (!lock || lock.ownerId !== req.user!.id) {
        return res.status(403).json({ success: false, error: { code: 'NO_CONTROL_LOCK', message: '제어권이 없습니다' } });
      }
      const interlockError = await remoteInterlockFailure(machineId);
      if (interlockError) return res.status(409).json({ success: false, error: { code: 'INTERLOCK_FAILED', message: interlockError } });

      const state = await redisService.get<string>(REDIS_KEYS.SCHEDULER_STATE(machineId)) ?? 'IDLE';
      if (state !== 'IDLE') {
        return res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: `현재 상태(${state})에서는 시작할 수 없습니다` } });
      }

      // PAUSED/CANCELLED 행은 PENDING으로 초기화 + 에러 정보 클리어
      await prisma.schedulerRow.updateMany({
        where: { machineDbId: machine.id, status: { in: ['PAUSED', 'CANCELLED'] } },
        data: { status: 'PENDING', lastError: null, lastErrorCode: null, lastErrorAt: null },
      });

      // PENDING 행 존재 확인
      const pendingRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id, status: 'PENDING' },
        orderBy: { order: 'asc' },
      });
      if (pendingRows.length === 0) {
        return res.status(400).json({ success: false, error: { code: 'NO_PENDING_ROWS', message: '실행할 행이 없습니다' } });
      }
      const protectedPendingProgram = pendingRows.flatMap((row) => [row.mainProgramNo, row.subProgramNo]).find((programNo) => programNo && isProgram9000(programNo));
      if (protectedPendingProgram && await isProgram9000OperationBlocked(machineId, protectedPendingProgram)) {
        return res.status(423).json({ success: false, error: { code: 'PROGRAM_9000_PROTECTED', message: `${protectedPendingProgram}은 파라미터 3202#4(NE9) 보호 상태이므로 실행할 수 없습니다.` } });
      }

      // 전체 큐 동기화 후 MQTT START 명령
      const allRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id },
        orderBy: { order: 'asc' },
      });
      const rowDtos = allRows.map(r => rowToDto(r, machineId));

      // 프로그램 파일전송 설정 — START payload에 포함 (Agent가 API 조회 없이 사용)
      const programTransferConfig = (machine.programTransferConfig ?? {}) as Record<string, unknown>;
      // 하위호환: 구버전 executionMode → mainMode fallback
      const normalizeMode = (value: unknown) => value === 'dnc' ? 'transfer' : value === 'transfer' ? 'transfer' : 'memory';
      const mainMode = normalizeMode(programTransferConfig.mainMode ?? programTransferConfig.executionMode);
      const subMode  = normalizeMode(programTransferConfig.subMode);
      const transferConfig = {
        mainTempProgramNo: Number(programTransferConfig.mainTempProgramNo ?? 7777),
        mainParkingProgramNo: Number(programTransferConfig.mainParkingProgramNo ?? 7776),
        subTempProgramNo: Number(programTransferConfig.subTempProgramNo ?? 7775),
        subParkingProgramNo: Number(programTransferConfig.subParkingProgramNo ?? 7774),
      };
      const pathConfigs = [
        { enabled: mainMode === 'transfer', temp: transferConfig.mainTempProgramNo, parking: transferConfig.mainParkingProgramNo, label: '메인' },
        { enabled: subMode === 'transfer', temp: transferConfig.subTempProgramNo, parking: transferConfig.subParkingProgramNo, label: '서브' },
      ];
      const invalidTransferConfig = pathConfigs.find(({ enabled, temp, parking }) =>
        enabled && (!Number.isInteger(temp) || !Number.isInteger(parking) || temp < 1 || temp > 7999 || parking < 1 || parking > 7999 || temp === parking)
      );
      if (invalidTransferConfig) {
        return res.status(400).json({
          success: false,
          error: { code: 'TRANSFER_CONFIG_INVALID', message: `${invalidTransferConfig.label} 임시·대피 프로그램 번호는 서로 다른 O0001~O7999여야 합니다.` },
        });
      }
      const path1 = resolveProgramRepositoryPath1(machineId, programTransferConfig);
      let transferPrograms: Awaited<ReturnType<typeof buildProgramTransferManifest>>[] = [];
      if (mainMode === 'transfer' || subMode === 'transfer') {
        try {
          transferPrograms = (await Promise.all(pendingRows.map(async (row) => {
            const manifests = [];
            if (mainMode === 'transfer') manifests.push(await buildProgramTransferManifest(path1, row.id, row.mainProgramNo, 1));
            if (subMode === 'transfer' && row.subProgramNo) manifests.push(await buildProgramTransferManifest(path1, row.id, row.subProgramNo, 2));
            return manifests;
          }))).flat();
          const metadata = await prisma.programRepositoryFile.findMany({
            where: { machineDbId: machine.id, programNo: { in: transferPrograms.filter((program) => program.path === 1).map((program) => program.programNo) } },
          });
          const metadataByProgram = new Map(metadata.map((program) => [program.programNo, program]));
          const manifestByRow = new Map(transferPrograms.filter((program) => program.path === 1).map((program) => [program.rowId, program]));
          const changedRow = pendingRows.find((row) => {
            const manifest = manifestByRow.get(row.id);
            return Boolean(row.mainProgramSha256 && manifest && row.mainProgramSha256 !== manifest.sha256);
          });
          if (changedRow) {
            await prisma.schedulerRow.update({
              where: { id: changedRow.id },
              data: {
                lastErrorCode: 'PROGRAM_REPOSITORY_FILE_MISMATCH',
                lastError: '등록 이후 프로그램 저장소 파일이 변경되었습니다. 재확인 후 실행하세요.',
                lastErrorAt: new Date(),
              },
            });
            return res.status(409).json({
              success: false,
              error: { code: 'PROGRAM_REPOSITORY_FILE_MISMATCH', message: `${changedRow.mainProgramNo} 프로그램이 등록 이후 변경되었습니다.` },
            });
          }
          await Promise.all(transferPrograms.filter((program) => program.path === 1).map((program) => {
            const item = metadataByProgram.get(program.programNo);
            return prisma.schedulerRow.update({
              where: { id: program.rowId },
              data: { mainProgramComment: item?.comment ?? '', mainProgramSha256: program.sha256 },
            });
          }));
          for (const row of rowDtos) {
            const program = transferPrograms.find((item) => item.rowId === row.id && item.path === 1);
            if (!program) continue;
            row.mainProgramComment = metadataByProgram.get(program.programNo)?.comment ?? '';
            row.mainProgramSha256 = program.sha256;
          }
        } catch (error) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'PROGRAM_REPOSITORY_INVALID',
              message: error instanceof Error ? error.message : 'Path1 프로그램 저장소 검증에 실패했습니다.',
            },
          });
        }
      }

      await redisService.set(REDIS_KEYS.SCHEDULER_ROWS(machineId), rowDtos);
      await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'RUNNING', 86400);

      await mqttService.publish(TOPICS.SERVER_SCHEDULER(machineId), {
        timestamp: new Date().toISOString(),
        type: 'START',
        rows: rowDtos,
        mainMode,
        subMode,
        transferPrograms,
        dncPrograms: transferPrograms,
        transferConfig,
      });

      wsService.sendSchedulerState(machineId, 'RUNNING');
      wsService.sendUserActivity(machineId, 'scheduler', { username: req.user!.username, displayName: req.user!.displayName || req.user!.username, role: req.user!.role }, '스케줄러 시작');

      res.json({ success: true });
    });
  } catch (err) {
    console.error('[Scheduler] start error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '시작 실패' } });
  }
});

// ─── POST /resume?machineId= ─────────────────────────────────────────────────

router.post('/resume', requireRole('ADMIN', 'HQ_ENGINEER'), async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    return await serializeSchedulerEdit(machineId, async () => {
      const lock = await redisService.getControlLock(machineId);
      if (!lock || lock.ownerId !== req.user!.id) {
        return res.status(403).json({ success: false, error: { code: 'NO_CONTROL_LOCK', message: '제어권이 없습니다' } });
      }
      const interlockError = await remoteInterlockFailure(machineId);
      if (interlockError) return res.status(409).json({ success: false, error: { code: 'INTERLOCK_FAILED', message: interlockError } });

      const state = await redisService.get<string>(REDIS_KEYS.SCHEDULER_STATE(machineId)) ?? 'IDLE';
      if (state !== 'PAUSED') {
        return res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: `현재 상태(${state})에서는 재개할 수 없습니다` } });
      }


      await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'RUNNING', 86400);

      await mqttService.publish(TOPICS.SERVER_SCHEDULER(machineId), {
        timestamp: new Date().toISOString(),
        type: 'RESUME',
      });

      wsService.sendSchedulerState(machineId, 'RUNNING');
      wsService.sendUserActivity(machineId, 'scheduler', { username: req.user!.username, displayName: req.user!.displayName || req.user!.username, role: req.user!.role }, '스케줄러 재개');

      res.json({ success: true });
    });
  } catch (err) {
    console.error('[Scheduler] resume error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '재개 실패' } });
  }
});

// ─── POST /pause?machineId= ──────────────────────────────────────────────────

router.post('/pause', requireRole('ADMIN', 'HQ_ENGINEER'), async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    const state = await redisService.get<string>(REDIS_KEYS.SCHEDULER_STATE(machineId)) ?? 'IDLE';
    if (state !== 'RUNNING') {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: `현재 상태(${state})에서는 일시정지할 수 없습니다` } });
    }

    // Server는 상태 변경을 Agent 보고 후에 처리 — 여기서는 Agent에 원사이클 스톱 요청만 전달
    await mqttService.publish(TOPICS.SERVER_SCHEDULER(machineId), {
      timestamp: new Date().toISOString(),
      type: 'PAUSE',
    });

    res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] pause error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '일시정지 실패' } });
  }
});

// ─── POST /cancel?machineId= ─────────────────────────────────────────────────

router.post('/cancel', requireRole('ADMIN', 'HQ_ENGINEER'), async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
    }

    const lock = await redisService.getControlLock(machineId);
    if (!lock || lock.ownerId !== req.user!.id) {
      return res.status(403).json({ success: false, error: { code: 'NO_CONTROL_LOCK', message: '제어권이 없습니다' } });
    }

    // 실행 중/일시정지 행을 모두 대기로 복귀 (카운트 유지 — 다음 실행 시 이어서 처리)
    await prisma.schedulerRow.updateMany({
      where: { machineDbId: machine.id, status: { in: ['RUNNING', 'PAUSED'] } },
      data: { status: 'PENDING' },
    });

    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);
    await redisService.del(REDIS_KEYS.SCHEDULER_RUNNING(machineId));

    await mqttService.publish(TOPICS.SERVER_SCHEDULER(machineId), {
      timestamp: new Date().toISOString(),
      type: 'CANCEL',
    });

    const allRows = await prisma.schedulerRow.findMany({
      where: { machineDbId: machine.id },
      orderBy: { order: 'asc' },
    });
    wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    wsService.sendSchedulerState(machineId, 'IDLE');
    wsService.sendUserActivity(machineId, 'scheduler', { username: req.user!.username, displayName: req.user!.displayName || req.user!.username, role: req.user!.role }, '스케줄러 취소');

    res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] cancel error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '취소 실패' } });
  }
});

// ─── DELETE /rows?machineId= ─────────────────────────────────────────────────
// 전체 행 삭제 (스케줄러 IDLE 상태로 전환)

router.delete('/rows', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromQuery, async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
    }

    const state = await redisService.get(REDIS_KEYS.SCHEDULER_STATE(machineId));
    const running = state === 'RUNNING' || state === 'PAUSED' ||
      await prisma.schedulerRow.findFirst({ where: { machineDbId: machine.id, status: 'RUNNING' } });
    if (running) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: '실행 중에는 삭제할 수 없습니다' } });
    }

    await prisma.schedulerRow.deleteMany({ where: { machineDbId: machine.id } });
    await redisService.set(REDIS_KEYS.SCHEDULER_ROWS(machineId), []);
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);

    wsService.sendSchedulerUpdate(machineId, []);
    wsService.sendSchedulerState(machineId, 'IDLE');

    return res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] clearAll error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '삭제 실패' } });
  }
}));

// ─── POST /reset?machineId= ──────────────────────────────────────────────────
// COMPLETED/CANCELLED 행 정리 (큐 초기화)

router.post('/reset', requireRole('ADMIN', 'HQ_ENGINEER'), withSchedulerEdit(editMachineFromQuery, async (req: Request, res: Response) => {
  try {
    const { machineId } = req.query as { machineId?: string };
    if (!machineId) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'machineId required' } });
    }

    const machine = await getMachineByMachineId(machineId);
    if (!machine) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '장비를 찾을 수 없습니다' } });
    }

    // RUNNING 행이 있으면 초기화 불가
    const state = await redisService.get(REDIS_KEYS.SCHEDULER_STATE(machineId));
    const running = state === 'RUNNING' || state === 'PAUSED' ||
      await prisma.schedulerRow.findFirst({ where: { machineDbId: machine.id, status: 'RUNNING' } });
    if (running) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_STATE', message: '실행 중에는 초기화할 수 없습니다' } });
    }

    // 전체 행 삭제 (큐 완전 초기화)
    await prisma.schedulerRow.deleteMany({ where: { machineDbId: machine.id } });

    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);

    const allRows = await prisma.schedulerRow.findMany({
      where: { machineDbId: machine.id },
      orderBy: { order: 'asc' },
    });
    await redisService.set(REDIS_KEYS.SCHEDULER_ROWS(machineId), allRows.map(r => rowToDto(r, machineId)));

    wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    wsService.sendSchedulerState(machineId, 'IDLE');

    res.json({ success: true });
  } catch (err) {
    console.error('[Scheduler] reset error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '초기화 실패' } });
  }
}));

// ─── Agent 이벤트 처리 함수 (index.ts에서 MQTT 핸들러로 호출) ────────────────

/**
 * M20_COMPLETE: Agent 보고 count를 DB/Redis에 반영 (count authority = Agent)
 */
export async function handleSchedulerM20(
  machineId: string,
  rowId: string,
  count: number
): Promise<void> {
  try {
    const row = await prisma.schedulerRow.update({
      where: { id: rowId },
      data: { count },
    });
    await syncRedisRows(machineId);
    wsService.sendSchedulerCount(machineId, rowId, count);
    // Control Lock TTL 자동 갱신 (M20 수신 = 장비 정상 동작 중)
    await renewControlLockForScheduler(machineId);
    console.log(`[Scheduler] M20 count update: ${machineId} row=${rowId} count=${count}/${row.preset}`);
  } catch (err) {
    console.error('[Scheduler] handleSchedulerM20 error:', err);
  }
}

/**
 * 스케줄러 동작 중 Control Lock TTL을 현재 보유자 기준으로 서버-사이드 갱신
 * Agent는 별도 인증 없이 MQTT로 이 흐름을 트리거한다.
 */
async function renewControlLockForScheduler(machineId: string): Promise<void> {
  try {
    const lock = await redisService.getControlLock(machineId);
    if (lock?.ownerId) {
      if (await redisService.extendControlLock(machineId, lock.ownerId)) {
        wsService.notifyControlLockChanged(machineId);
      }
    }
  } catch (err) {
    console.error('[Scheduler] renewControlLock error:', err);
  }
}

/**
 * SCHEDULER_ROW_COMPLETED: 행 완료 처리
 */
export async function handleSchedulerRowCompleted(machineId: string, rowId: string): Promise<void> {
  try {
    await prisma.schedulerRow.update({
      where: { id: rowId },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    await syncRedisRows(machineId);

    const machine = await getMachineByMachineId(machineId);
    if (machine) {
      const allRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id },
        orderBy: { order: 'asc' },
      });
      wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    }
  } catch (err) {
    console.error('[Scheduler] handleSchedulerRowCompleted error:', err);
  }
}

/**
 * SCHEDULER_COMPLETED: 전체 큐 완료 처리
 */
export async function handleSchedulerCompleted(machineId: string): Promise<void> {
  try {
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);
    await redisService.del(REDIS_KEYS.SCHEDULER_RUNNING(machineId));
    wsService.sendSchedulerState(machineId, 'IDLE');
    wsService.sendUserActivity(machineId, 'scheduler', null, '스케줄러 완료');
    console.log(`[Scheduler] Queue completed: ${machineId}`);
  } catch (err) {
    console.error('[Scheduler] handleSchedulerCompleted error:', err);
  }
}

/**
 * SCHEDULER_PAUSED: 원사이클 스톱 완료 또는 인터록 감지 후 정상 정지
 */
export async function handleSchedulerPaused(
  machineId: string,
  rowId?: string,
  code?: string,
  message?: string
): Promise<void> {
  try {
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'PAUSED', 86400);

    if (rowId) {
      await prisma.schedulerRow.update({
        where: { id: rowId },
        data: {
          status: 'PAUSED',
          lastError: message ?? null,
          lastErrorCode: code ?? null,
          lastErrorAt: message ? new Date() : null,
        },
      });
    }

    const machine = await getMachineByMachineId(machineId);
    if (machine) {
      const allRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id },
        orderBy: { order: 'asc' },
      });
      wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    }
    wsService.sendSchedulerState(machineId, 'PAUSED');

    if (code && message) {
      wsService.sendSchedulerError(machineId, code, message, rowId);
      wsService.sendUserActivity(machineId, 'scheduler', null, '인터록 조건에 의한 일시정지', `${code}: ${message}`);
    } else {
      wsService.sendUserActivity(machineId, 'scheduler', null, '스케줄러 일시정지');
    }
  } catch (err) {
    console.error('[Scheduler] handleSchedulerPaused error:', err);
  }
}

/**
 * SCHEDULER_CONTROL_DENIED: 인터락 불만족으로 제어 거부
 * 행 lastError 미기록. 상태 IDLE 유지. WS 알림만 전송.
 */
export async function handleSchedulerControlDenied(
  machineId: string,
  code: string,
  message: string
): Promise<void> {
  try {
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);
    wsService.sendSchedulerState(machineId, 'IDLE');
    wsService.sendSchedulerError(machineId, code, message, undefined);
    wsService.sendUserActivity(machineId, 'scheduler', null, '인터록 조건에 의한 제어 거부', `${code}: ${message}`);
    console.log(`[Scheduler] CONTROL DENIED: ${machineId} code=${code}: ${message}`);
  } catch (err) {
    console.error('[Scheduler] handleSchedulerControlDenied error:', err);
  }
}

/**
 * SCHEDULER_ERROR: 비정상 정지 처리
 */
export async function handleSchedulerError(
  machineId: string,
  code: string,
  message: string,
  rowId?: string
): Promise<void> {
  try {
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'ERROR', 86400);

    if (rowId) {
      // 대기로 복귀 (카운트 유지, 에러 정보 보존 — 다음 실행 시 재시도 가능)
      await prisma.schedulerRow.update({
        where: { id: rowId },
        data: { status: 'PENDING', lastError: message, lastErrorCode: code, lastErrorAt: new Date() },
      });
    } else {
      // rowId 없는 에러 — 모든 RUNNING/PAUSED 행을 대기로
      await prisma.schedulerRow.updateMany({
        where: { machineDbId: (await getMachineByMachineId(machineId))?.id ?? '', status: { in: ['RUNNING', 'PAUSED'] } },
        data: { status: 'PENDING' },
      });
    }

    const machine = await getMachineByMachineId(machineId);
    if (machine) {
      const allRows = await prisma.schedulerRow.findMany({
        where: { machineDbId: machine.id },
        orderBy: { order: 'asc' },
      });
      wsService.sendSchedulerUpdate(machineId, allRows.map(r => rowToDto(r, machineId)));
    }
    // 에러 발생 → 행은 PENDING으로 리셋, 상태는 IDLE — 이벤트 로그에 에러 표시
    await redisService.set(REDIS_KEYS.SCHEDULER_STATE(machineId), 'IDLE', 86400);
    wsService.sendSchedulerState(machineId, 'IDLE');
    wsService.sendSchedulerError(machineId, code, message, rowId);
    wsService.sendUserActivity(machineId, 'scheduler', null, '스케줄러 오류 정지', `${code}: ${message}`);

    console.log(`[Scheduler] ERROR: ${machineId} code=${code} row=${rowId ?? '-'}: ${message}`);
  } catch (err) {
    console.error('[Scheduler] handleSchedulerError error:', err);
  }
}

export default router;
