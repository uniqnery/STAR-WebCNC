// Template Routes
// CRUD for CNC templates (HQ_ENGINEER only for writes)

import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import { mqttService, TOPICS } from '../lib/mqtt';
import { authenticate, authorize } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { ApiResponse } from '../types';
import { UserRole, Prisma } from '@prisma/client';
import { commandWaiter } from '../lib/commandWaiter';
import { randomUUID } from 'node:crypto';
import { serialDataWrite } from '../lib/serialDataWrite';
import { wsService } from '../lib/websocket';
import { templateCode, templateReferenceWhere } from '../lib/templateIdentityRules';
import { assertTemplateCodeAvailable, persistTemplateUpdate, recoverTemplateFileOperations } from '../lib/templatePersistence';
import { assertAgentsSupportTemplateRename } from '../lib/templateAgentIdentity';
import multer from 'multer';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createAuditLog } from './audit';
import { readPushConfig, validatePushConfig, withPushAddrs } from '../lib/pushAlerts';
import { renameTemplateGuideFile } from '../lib/alarmGuideStore';
import { pushAlertMonitor } from '../lib/pushAlertRuntime';
const router = Router();

// Equipment photos shown in the dashboard machine detail. One photo per template, keyed by the stable UUID.
const PHOTO_DIR = path.join(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'), 'template-photos');
const PHOTO_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type PhotoExt = keyof typeof PHOTO_TYPES;
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const receivePhoto = (req: Request, res: Response, next: NextFunction) => photoUpload.single('photo')(req, res, error => {
  if (error instanceof multer.MulterError) return res.status(400).json({ success: false, error: { code: 'INVALID_PHOTO',
    message: error.code === 'LIMIT_FILE_SIZE' ? '사진은 10MB까지 올릴 수 있습니다.' : '사진 한 장만 올릴 수 있습니다.' } });
  return next(error);
});
/** Detects the image type from its bytes; the declared name or MIME type is not trusted. */
export function photoExtension(data: Buffer): PhotoExt | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.length >= 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
async function findPhoto(templateUuid: string): Promise<{ file: string; ext: PhotoExt } | null> {
  for (const ext of Object.keys(PHOTO_TYPES) as PhotoExt[]) {
    const file = path.join(PHOTO_DIR, `${templateUuid}.${ext}`);
    try { await fs.access(file); return { file, ext }; } catch { /* try the next type */ }
  }
  return null;
}
async function removePhotos(templateUuid: string, keep?: PhotoExt): Promise<void> {
  await Promise.all((Object.keys(PHOTO_TYPES) as PhotoExt[]).filter(ext => ext !== keep)
    .map(ext => fs.rm(path.join(PHOTO_DIR, `${templateUuid}.${ext}`), { force: true })));
}
const activeTemplate = (id: string) => prisma.template.findFirst({ where: { ...templateReferenceWhere(id), isActive: true }, select: { id: true, templateId: true } });
/**
 * GET /api/templates
 * Get all templates - Agent/공개 접근 가능 (읽기 전용)
 */
router.get('/', asyncHandler(async (
  _req: Request,
  res: Response<ApiResponse<unknown>>
) => {
  const templates = await prisma.template.findMany({
    where: { isActive: true },
    select: {
      id: true,
      templateId: true,
      counterSourceKey: true,
      version: true,
      name: true,
      description: true,
      cncType: true,
      seriesName: true,
      systemInfo: true,
      axisConfig: true,
      pmcMap: true,
      interlockModules: true,
      remoteControlInterlock: true,
      virtualPanel: true,
      panelLayout: true,
      topBarInterlock: true,
      offsetConfig: true,
      counterConfig: true,
      toolLifeConfig: true,
      schedulerConfig: true,
      capabilities: true,
      extraPmcAddrs: true,
      pushConfig: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      createdBy: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  // 예전 형식(machiningMode)도 편집 화면이 쓰는 조건 목록 형식으로 바꿔 보낸다
  return res.json({ success: true, data: templates.map(t => ({ ...t, pushConfig: readPushConfig(t.pushConfig) })) });
}));

/**
 * GET /api/templates/:id
 * Get single template by UUID or templateId
 */
router.get('/:id', asyncHandler(async (
  req: Request,
  res: Response<ApiResponse<unknown>>
) => {
  const { id } = req.params;

  // Support both UUID (id) and templateId string
  const template = await prisma.template.findFirst({
    where: {
      ...templateReferenceWhere(id),
      isActive: true,
    },
  });

  if (!template) {
    return res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' },
    });
  }

  // 에이전트가 이 응답으로 템플릿을 받는다 — 알림용 PMC 주소도 계속 읽도록 합쳐 준다.
  return res.json({ success: true, data: withPushAddrs({ ...template, pushConfig: readPushConfig(template.pushConfig) }) });
}));

/**
 * POST /api/templates
 * Create new template (HQ_ENGINEER only)
 */
router.post('/',
  authenticate, authorize(UserRole.HQ_ENGINEER),
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    return serialDataWrite('template-files', async () => {
    await recoverTemplateFileOperations();
    const body = req.body as Record<string, unknown>;
    body.templateId = templateCode(body.templateId);
    await assertTemplateCodeAvailable(body.templateId as string);

    // Validate required fields
    if (!body.templateId || !body.name || !body.cncType || !body.seriesName) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'templateId, name, cncType, seriesName은 필수입니다.',
        },
      });
    }

    let pushConfig: Prisma.InputJsonValue;
    try { pushConfig = validatePushConfig(body.pushConfig) as unknown as Prisma.InputJsonValue; }
    catch (error) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: (error as Error).message } });
    }

    // Check for duplicate templateId
    const existing = await prisma.template.findUnique({
      where: { templateId: body.templateId as string },
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        error: { code: 'CONFLICT', message: '이미 존재하는 templateId입니다.' },
      });
    }

    const template = await prisma.$transaction(async tx => {
    const created = await tx.template.create({
      data: {
        templateId:            body.templateId as string,
        version:               (body.version as string) || '1.0.0',
        name:                  body.name as string,
        description:           (body.description as string) || '',
        cncType:               body.cncType as string,
        seriesName:            body.seriesName as string,
        systemInfo:            (body.systemInfo ?? {}) as Prisma.InputJsonValue,
        axisConfig:            (body.axisConfig ?? {}) as Prisma.InputJsonValue,
        pmcMap:                (body.pmcMap ?? {}) as Prisma.InputJsonValue,
        interlockConfig:       (body.interlockConfig ?? {}) as Prisma.InputJsonValue,
        interlockModules:      (body.interlockModules ?? {}) as Prisma.InputJsonValue,
        remoteControlInterlock:(body.remoteControlInterlock ?? {}) as Prisma.InputJsonValue,
        virtualPanel:          (body.virtualPanel ?? {}) as Prisma.InputJsonValue,
        panelLayout:           (body.panelLayout ?? []) as Prisma.InputJsonValue,
        topBarInterlock:       (body.topBarInterlock ?? {}) as Prisma.InputJsonValue,
        offsetConfig:          (body.offsetConfig ?? {}) as Prisma.InputJsonValue,
        counterConfig:         (body.counterConfig ?? {}) as Prisma.InputJsonValue,
        toolLifeConfig:        (body.toolLifeConfig ?? {}) as Prisma.InputJsonValue,
        extraPmcAddrs:         (body.extraPmcAddrs ?? []) as Prisma.InputJsonValue,
        schedulerConfig:       (body.schedulerConfig ?? {}) as Prisma.InputJsonValue,
        capabilities:          (body.capabilities ?? {}) as Prisma.InputJsonValue,
        pushConfig,
        createdBy:             req.user?.username || '',
      },
    });

    await tx.templateFileOperation.create({ data: { templateUuid: created.id, nextId: created.templateId,
      snapshot: JSON.parse(JSON.stringify(created)) as Prisma.InputJsonValue } });
    return created;
    });
    await recoverTemplateFileOperations();
    return res.status(201).json({ success: true, data: template });
    });
  })
);

/**
 * PUT /api/templates/:id
 * Update template (HQ_ENGINEER only)
 */
router.put('/:id',
  authenticate, authorize(UserRole.HQ_ENGINEER),
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    return serialDataWrite('template-files', async () => {
    await recoverTemplateFileOperations();
    const { id } = req.params;
    const body = req.body as Record<string, unknown>;

    const existing = await prisma.template.findFirst({
      where: { ...templateReferenceWhere(id), isActive: true },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' },
      });
    }

    // Build update data (only provided fields)
    type TemplateUpdateInput = {
      templateId?: string;
      version?: string;
      name?: string;
      description?: string;
      cncType?: string;
      seriesName?: string;
      systemInfo?: object;
      axisConfig?: object;
      pmcMap?: object;
      interlockConfig?: object;
      interlockModules?: object;
      remoteControlInterlock?: object;
      virtualPanel?: object;
      panelLayout?: unknown[];
      topBarInterlock?: object;
      schedulerConfig?: object;
      offsetConfig?: object;
      counterConfig?: object;
      toolLifeConfig?: object;
      capabilities?: object;
      extraPmcAddrs?: unknown[];
      pushConfig?: object;
    };

    const updateData: TemplateUpdateInput = {};
    const jsonFields = [
      'systemInfo', 'axisConfig', 'pmcMap', 'interlockConfig',
      'interlockModules', 'remoteControlInterlock', 'virtualPanel',
      'panelLayout', 'topBarInterlock', 'schedulerConfig',
      'offsetConfig', 'counterConfig', 'toolLifeConfig',
      'capabilities', 'extraPmcAddrs', 'pushConfig',
    ] as const;
    const strFields = ['templateId', 'version', 'name', 'description', 'cncType', 'seriesName'] as const;

    for (const f of strFields) {
      if (body[f] !== undefined) (updateData as Record<string, unknown>)[f] = body[f];
    }
    for (const f of jsonFields) {
      if (body[f] !== undefined) (updateData as Record<string, unknown>)[f] = body[f];
    }
    if (body.pushConfig !== undefined) {
      try { updateData.pushConfig = validatePushConfig(body.pushConfig); }
      catch (error) {
        return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: (error as Error).message } });
      }
    }

    const expected = new Date(String(body.expectedUpdatedAt ?? body.updatedAt ?? ''));
    if (!Number.isFinite(expected.getTime())) return res.status(409).json({ success: false, error: {
      code: 'TEMPLATE_VERSION_REQUIRED', message: '최신 템플릿을 불러온 뒤 저장하세요.' } });
      if (updateData.templateId !== undefined) {
        updateData.templateId = templateCode(updateData.templateId);
        if (updateData.templateId !== existing.templateId) {
          await assertTemplateCodeAvailable(updateData.templateId, existing);
          await assertAgentsSupportTemplateRename(existing);
        }
      }
      const updated = await persistTemplateUpdate(existing, updateData as Prisma.TemplateUpdateManyMutationInput, expected,
        { ...req.user!, ipAddress: req.ip || '' });
      pushAlertMonitor.invalidate();
      if (updateData.templateId !== undefined && updateData.templateId !== existing.templateId) {
        await renameTemplateGuideFile(existing.templateId, existing.id).catch(() => console.error('[AlarmGuide] rename file failed'));
      }
      return res.json({ success: true, data: updated });
    });
  })
);

/**
 * DELETE /api/templates/:id
 * Soft-delete template (HQ_ENGINEER only)
 * Cannot delete if machines are using this template
 */
router.delete('/:id',
  authenticate, authorize(UserRole.HQ_ENGINEER),
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    return serialDataWrite('template-files', async () => {
    await recoverTemplateFileOperations();
    const { id } = req.params;

    const existing = await prisma.template.findFirst({
      where: { ...templateReferenceWhere(id), isActive: true },
      include: { _count: { select: { machines: true } } },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' },
      });
    }

    if (existing._count.machines > 0) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'IN_USE',
          message: `이 템플릿을 사용 중인 설비가 ${existing._count.machines}대 있습니다. 설비 연결을 먼저 해제하세요.`,
        },
      });
    }

    await prisma.template.update({
      where: { id: existing.id },
      data: { isActive: false },
    });

    return res.json({ success: true, data: { id: existing.id, deleted: true } });
    });
  })
);

/**
 * GET /api/templates/:id/photo
 * Equipment photo for the dashboard. Public like the template list, because an <img> cannot send the bearer token.
 */
router.get('/:id/photo', asyncHandler(async (req: Request, res: Response) => {
  const template = await activeTemplate(req.params.id);
  const photo = template && await findPhoto(template.id);
  if (!photo) return res.status(404).end();
  res.setHeader('Content-Type', PHOTO_TYPES[photo.ext]);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(await fs.readFile(photo.file));
}));

/**
 * POST /api/templates/:id/photo (multipart field "photo")
 * Stores the photo and returns the address to put in systemInfo.photoUrl; the editor saves the template as usual.
 */
router.post('/:id/photo',
  authenticate, authorize(UserRole.HQ_ENGINEER), receivePhoto,
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    const template = await activeTemplate(req.params.id);
    if (!template) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' } });
    const ext = req.file ? photoExtension(req.file.buffer) : null;
    if (!req.file || !ext) return res.status(400).json({ success: false, error: { code: 'INVALID_PHOTO', message: 'JPG, PNG, WebP 사진만 올릴 수 있습니다.' } });
    await fs.mkdir(PHOTO_DIR, { recursive: true });
    const target = path.join(PHOTO_DIR, `${template.id}.${ext}`), temporary = `${target}.tmp-${randomUUID()}`;
    await fs.writeFile(temporary, req.file.buffer, { flag: 'wx' });
    await fs.rename(temporary, target);
    await removePhotos(template.id, ext);
    await createAuditLog({ userId: req.user!.id, userRole: req.user!.role, action: 'template.photo_upload', targetType: 'template',
      targetId: template.templateId, params: { size: req.file.size, type: ext }, result: 'success', ipAddress: req.ip ?? 'unknown' });
    return res.json({ success: true, data: { photoUrl: `/api/templates/${template.id}/photo?v=${Date.now()}` } });
  })
);

/**
 * DELETE /api/templates/:id/photo
 */
router.delete('/:id/photo',
  authenticate, authorize(UserRole.HQ_ENGINEER),
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    const template = await activeTemplate(req.params.id);
    if (!template) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' } });
    await removePhotos(template.id);
    await createAuditLog({ userId: req.user!.id, userRole: req.user!.role, action: 'template.photo_delete', targetType: 'template',
      targetId: template.templateId, result: 'success', ipAddress: req.ip ?? 'unknown' });
    return res.json({ success: true, data: { deleted: true } });
  })
);

/**
 * POST /api/templates/:id/reload
 * Notify all Agents to reload template cache (HQ_ENGINEER only)
 * Sends MQTT command to all machines using this template
 */
router.post('/:id/reload',
  authenticate, authorize(UserRole.HQ_ENGINEER),
  asyncHandler(async (req: Request, res: Response<ApiResponse<unknown>>) => {
    const { id } = req.params;

    const template = await prisma.template.findFirst({
      where: { ...templateReferenceWhere(id), isActive: true },
      include: {
        machines: {
          where: { isActive: true },
          select: { machineId: true },
        },
      },
    });

    if (!template) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' },
      });
    }

    // Send RELOAD_TEMPLATE command to each machine using this template
    const notified: string[] = [];
    const failed: string[] = [];
    await Promise.all(template.machines.map(async machine => {
      try {
        const correlationId = `reload-${randomUUID()}`;
        const waiting = commandWaiter.wait(correlationId, 10000);
        void waiting.catch(() => undefined);
        await mqttService.publish(TOPICS.COMMAND_TO(machine.machineId), {
          command: 'RELOAD_TEMPLATE',
          correlationId,
          machineId: machine.machineId,
          params: { templateId: template.templateId },
          timestamp: new Date().toISOString(),
        });
        const applied = await waiting;
        if (applied.status !== 'success' || (applied.result as { templateId?: string } | undefined)?.templateId !== template.templateId)
          throw new Error('RELOAD_FAILED');
        const identity = applied.result as { identityVersion?: number; updatedAt?: string; id?: string; counterSourceKey?: string };
        if (identity.identityVersion === 1 && (identity.id !== template.id || identity.counterSourceKey !== template.counterSourceKey
          || Date.parse(identity.updatedAt ?? '') !== template.updatedAt.getTime())) throw new Error('STALE_TEMPLATE_APPLY');
        notified.push(machine.machineId);
      } catch {
        failed.push(machine.machineId);
      }
    }));
    // Another editor may have saved while Agents were replying.
    const latest = await prisma.template.findUnique({ where: { id: template.id }, select: { updatedAt: true } });
    if (!latest || latest.updatedAt.getTime() !== template.updatedAt.getTime()) {
      failed.push(...notified.splice(0));
    }
    wsService.broadcast({ type: 'template_changed', timestamp: new Date().toISOString(), payload: { templateId: template.templateId } });
    return res.json({
      success: true,
      data: {
        templateId: template.templateId,
        notifiedMachines: notified,
        pendingMachines: failed,
        totalMachines: template.machines.length,
      },
    });
  })
);

export default router;
