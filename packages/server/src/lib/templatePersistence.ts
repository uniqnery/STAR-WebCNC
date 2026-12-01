import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { AppError } from '../middleware/error';
import { exportTemplateToFile, templateDirectory } from './templateSync';
import { templateCode, templateFilename, templateFilenameKey } from './templateIdentityRules';

export async function assertTemplateCodeAvailable(code: string, current?: { id: string; templateId: string }) {
  const templates = await prisma.template.findMany({ select: { id: true, templateId: true } });
  if (templates.some(t => t.id !== current?.id && templateFilenameKey(t.templateId) === templateFilenameKey(code)))
    throw new AppError(409, 'TEMPLATE_ID_CONFLICT', '같은 ID 또는 같은 파일명으로 저장되는 템플릿이 있습니다.');
  if (!current || templateFilenameKey(code) !== templateFilenameKey(current.templateId)) {
    try { await fs.access(path.join(templateDirectory(), templateFilename(code))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    throw new AppError(409, 'TEMPLATE_FILE_CONFLICT', '같은 이름의 템플릿 파일이 있습니다. 기존 파일을 확인하세요.');
  }
}

export async function completeTemplateFileOperation(operation: { id: string; previousId: string | null; nextId: string; snapshot: unknown }) {
  const directory = templateDirectory();
  // Copy the old file before replacing it, including case-only renames on Windows.
  const previous = operation.previousId ? path.join(directory, templateFilename(operation.previousId)) : null;
  const next = path.join(directory, templateFilename(operation.nextId));
  const archived = previous ? path.join(directory, '.retired', operation.id + '-' + path.basename(previous)) : null;
  if (previous && archived) {
    try {
      const data = JSON.parse(await fs.readFile(previous, 'utf8'));
      if (data.templateId === operation.previousId) {
        await fs.mkdir(path.dirname(archived), { recursive: true });
        try { await fs.copyFile(previous, archived, 1); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  await exportTemplateToFile(operation.snapshot as Record<string, unknown>);
  if (previous && previous.toLowerCase() !== next.toLowerCase()) {
    try {
      const data = JSON.parse(await fs.readFile(previous, 'utf8'));
      if (data.templateId !== operation.previousId) throw new Error('PREVIOUS_TEMPLATE_FILE_CHANGED');
      await fs.unlink(previous);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  await prisma.templateFileOperation.update({ where: { id: operation.id }, data: { completedAt: new Date() } });
}

export async function recoverTemplateFileOperations() {
  const pending = await prisma.templateFileOperation.findMany({ where: { completedAt: null }, orderBy: { createdAt: 'asc' } });
  for (const operation of pending) {
    try { await completeTemplateFileOperation(operation); }
    catch { throw new AppError(503, 'TEMPLATE_FILE_PENDING', 'DB에는 저장됐지만 파일 동기화가 미완료입니다. 파일 권한·여유 공간을 확인한 뒤 다시 시도하세요.'); }
  }
}

export async function persistTemplateUpdate(existing: { id: string; templateId: string }, data: Prisma.TemplateUpdateManyMutationInput, expected: Date,
  actor: { id: string; role: string; username: string; displayName?: string; ipAddress: string }) {
  const code = data.templateId === undefined ? existing.templateId : templateCode(data.templateId);
  await assertTemplateCodeAvailable(code, existing);
  const saved = await prisma.$transaction(async tx => {
    const changed = await tx.template.updateMany({ where: { id: existing.id, isActive: true, updatedAt: expected },
      data: { ...data, templateId: code, updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)) } });
    if (changed.count !== 1) throw new AppError(409, 'TEMPLATE_CONFLICT', '다른 창에서 변경됐습니다. 최신 설정을 확인한 뒤 다시 편집하세요.');
    const template = await tx.template.findUniqueOrThrow({ where: { id: existing.id } });
    const operation = await tx.templateFileOperation.create({ data: { templateUuid: template.id, previousId: existing.templateId, nextId: template.templateId,
      snapshot: JSON.parse(JSON.stringify(template)) as Prisma.InputJsonValue } });
    if (existing.templateId !== template.templateId) await tx.auditLog.create({ data: { userId: actor.id, userRole: actor.role, actorDisplayName: actor.displayName || actor.username,
      action: 'template.rename', targetType: 'template', targetId: template.id, result: 'success', ipAddress: actor.ipAddress,
      params: { previousId: existing.templateId, nextId: template.templateId } } });
    return { template, operation };
  });
  try { await completeTemplateFileOperation(saved.operation); }
  catch { throw new AppError(503, 'TEMPLATE_FILE_PENDING', 'DB 저장은 완료됐지만 파일 동기화를 확인하지 못했습니다. 다시 시도할 때 파일 복구를 먼저 진행합니다.'); }
  return saved.template;
}
