// 알람 조치 목록·현장 메모 API
// - 목록 관리(양식·가져오기·내보내기·미등록 알람): 본사 엔지니어
// - 조치 보기(lookup): 로그인한 모든 사용자
// - 메모 기록 작성: 관리자(대표 관리자 포함)·본사 엔지니어 (이 서버 DB에만 저장, 감사 로그)
// - 메모 수정: 작성한 본인만 / 삭제: 본인·대표 관리자·본사 엔지니어

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { prisma } from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { createAuditLog } from './audit';
import { alarmCategoryOf } from '../lib/alarmCategory';
import {
  COMMON_SCOPE, guideLabel, matchGuide, readGuideWorkbook, writeGuideWorkbook, type GuideCandidate, type GuideKind,
} from '../lib/alarmGuides';
import { diffGuides, listGuides, replaceGuides, resolveScope } from '../lib/alarmGuideStore';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const HQ = requireRole(['HQ_ENGINEER']);
const MEMO_WRITERS = requireRole(['ADMIN', 'HQ_ENGINEER']);
export const MAX_MEMO_LENGTH = 2000;

const fail = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ success: false, error: { code, message } });

function sendXlsx(res: Response, buffer: Buffer, fileName: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="alarm-guide.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.send(buffer);
}

// 남의 메모까지 지울 수 있는 사람: 본사 엔지니어, 대표 관리자
export function canModerateMemos(user: { role: string; isRepresentative?: boolean }) {
  return user.role === 'HQ_ENGINEER' || (user.role === 'ADMIN' && user.isRepresentative === true);
}
export function memoPermissions(user: { id: string; role: string; isRepresentative?: boolean }, createdById: string) {
  const writer = user.role === 'ADMIN' || user.role === 'HQ_ENGINEER';
  const own = writer && user.id === createdById;
  return { canEdit: own, canDelete: own || canModerateMemos(user) };
}

const actor = (req: Request) => ({ userId: req.user!.id, userRole: req.user!.role, ipAddress: req.ip || 'unknown' });

// ── 목록 범위(공통 + 템플릿별) ─────────────────────────────
router.get('/scopes', authenticate, HQ, async (_req, res, next) => {
  try {
    const [templates, counts] = await Promise.all([
      prisma.template.findMany({ where: { isActive: true }, orderBy: { name: 'asc' },
        select: { id: true, templateId: true, name: true, seriesName: true, machines: { select: { machineId: true, name: true } } } }),
      prisma.alarmGuide.groupBy({ by: ['scopeKey'], _count: { _all: true }, _max: { updatedAt: true } }),
    ]);
    const countOf = new Map(counts.map(c => [c.scopeKey, { count: c._count._all, updatedAt: c._max.updatedAt }]));
    res.json({ success: true, data: [
      { scope: COMMON_SCOPE, kind: 'common', name: 'FANUC 공통 알람', templateId: null, seriesName: null, machines: [],
        ...(countOf.get(COMMON_SCOPE) ?? { count: 0, updatedAt: null }) },
      ...templates.map(t => ({ scope: t.id, kind: 'template', name: t.name, templateId: t.templateId, seriesName: t.seriesName,
        machines: t.machines, ...(countOf.get(t.id) ?? { count: 0, updatedAt: null }) })),
    ] });
  } catch (error) { next(error); }
});

// ── 빈 양식 ───────────────────────────────────────────────
router.get('/form/:kind', authenticate, HQ, async (req, res, next) => {
  try {
    const kind: GuideKind = req.params.kind === 'common' ? 'common' : 'template';
    const title = kind === 'common' ? 'FANUC 공통 알람 조치 목록 양식' : '장비 알람 조치 목록 양식';
    sendXlsx(res, await writeGuideWorkbook(kind, [], title), kind === 'common' ? 'FANUC공통알람_양식.xlsx' : '장비알람_양식.xlsx');
  } catch (error) { next(error); }
});

// ── 미등록 알람: 실제로 났는데 조치 목록에 없는 알람 (발생 횟수 순) ──
router.get('/unregistered', authenticate, HQ, async (_req, res, next) => {
  try {
    const [groups, machines, guides] = await Promise.all([
      prisma.alarm.groupBy({ by: ['machineDbId', 'category', 'alarmNo'], _count: { _all: true }, _max: { occurredAt: true, alarmMsg: true } }),
      prisma.machine.findMany({ select: { id: true, machineId: true, name: true, templateId: true, template: { select: { name: true, seriesName: true } } } }),
      prisma.alarmGuide.findMany(),
    ]);
    const machineOf = new Map(machines.map(m => [m.id, m]));
    const merged = new Map<string, { templateDbId: string; templateName: string; category: string | null; alarmNo: number; alarmMsg: string;
      count: number; lastAt: Date | null; machines: Set<string> }>();
    for (const group of groups) {
      const machine = machineOf.get(group.machineDbId);
      if (!machine) continue;
      const category = alarmCategoryOf(undefined, group.category) ?? null;
      if (matchGuide(guides as GuideCandidate[], machine.templateId, machine.template?.seriesName ?? '', category ?? undefined, group.alarmNo)) continue;
      const key = `${machine.templateId}|${category ?? ''}|${group.alarmNo}`;
      const row = merged.get(key) ?? { templateDbId: machine.templateId, templateName: machine.template?.name ?? '', category, alarmNo: group.alarmNo,
        alarmMsg: group._max.alarmMsg ?? '', count: 0, lastAt: null, machines: new Set<string>() };
      row.count += group._count._all;
      if (group._max.occurredAt && (!row.lastAt || group._max.occurredAt > row.lastAt)) row.lastAt = group._max.occurredAt;
      row.machines.add(machine.name || machine.machineId);
      merged.set(key, row);
    }
    // 같은 알람이 구분 없는 예전 기록과 구분 있는 기록으로 나뉘면 구분 있는 쪽에 합친다
    for (const [key, row] of merged) {
      if (row.category) continue;
      const target = [...merged.values()].find(r => r !== row && r.category && r.templateDbId === row.templateDbId && r.alarmNo === row.alarmNo);
      if (!target) continue;
      target.count += row.count;
      row.machines.forEach(m => target.machines.add(m));
      if (row.lastAt && (!target.lastAt || row.lastAt > target.lastAt)) target.lastAt = row.lastAt;
      merged.delete(key);
    }
    const data = [...merged.values()].map(r => ({ ...r, machines: [...r.machines] }))
      .sort((a, b) => b.count - a.count || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

// ── 조치 보기 ─────────────────────────────────────────────
router.get('/lookup', authenticate, async (req, res, next) => {
  try {
    const machineId = String(req.query.machineId ?? '');
    const alarmNo = Number(req.query.alarmNo);
    if (!machineId || !Number.isInteger(alarmNo) || alarmNo < 0) return fail(res, 400, 'VALIDATION_ERROR', '장비와 알람 번호가 필요합니다.');
    const machine = await prisma.machine.findUnique({ where: { machineId },
      select: { id: true, templateId: true, template: { select: { name: true, seriesName: true, isActive: true } } } });
    if (!machine) return fail(res, 404, 'NOT_FOUND', '장비를 찾을 수 없습니다.');
    const category = alarmCategoryOf(undefined, String(req.query.category ?? ''));
    const candidates = await prisma.alarmGuide.findMany({ where: { alarmNo, scopeKey: { in: [machine.templateId, COMMON_SCOPE] } } });
    const match = matchGuide(candidates as GuideCandidate[], machine.templateId, machine.template?.seriesName ?? '', category, alarmNo);
    const memoCategory = match?.guide.category ?? category ?? '';
    const memos = await prisma.alarmGuideMemo.findMany({
      where: { templateDbId: machine.templateId, alarmNo, deletedAt: null, ...(memoCategory ? { category: { in: [memoCategory, ''] } } : {}) },
      orderBy: { createdAt: 'desc' },
      select: { id: true, text: true, createdAt: true, updatedAt: true, createdById: true,
        createdBy: { select: { username: true, displayName: true } }, updatedBy: { select: { username: true, displayName: true } },
        machine: { select: { machineId: true, name: true } } },
    });
    const who = (u: { username: string; displayName: string } | null) => (u ? u.displayName || u.username : null);
    res.json({ success: true, data: {
      category: memoCategory || null,
      label: memoCategory ? guideLabel(memoCategory, alarmNo) : String(alarmNo),
      source: match?.source ?? null,
      templateName: machine.template?.name ?? '',
      guide: match ? { ...match.guide, scopeKey: undefined } : null,
      memos: memos.map(m => ({ id: m.id, text: m.text, createdAt: m.createdAt, updatedAt: m.updatedAt,
        createdBy: who(m.createdBy), updatedBy: who(m.updatedBy), machineName: m.machine ? m.machine.name || m.machine.machineId : null,
        ...memoPermissions(req.user!, m.createdById) })),
      canWriteMemo: req.user!.role === 'ADMIN' || req.user!.role === 'HQ_ENGINEER',
    } });
  } catch (error) { next(error); }
});

// ── 현장 메모 ─────────────────────────────────────────────
function memoText(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : '';
  return text && text.length <= MAX_MEMO_LENGTH ? text : null;
}

router.post('/memos', authenticate, MEMO_WRITERS, async (req, res, next) => {
  try {
    const text = memoText(req.body?.text);
    const alarmNo = Number(req.body?.alarmNo);
    if (!text) return fail(res, 400, 'VALIDATION_ERROR', `메모를 ${MAX_MEMO_LENGTH}자 이내로 입력하세요.`);
    if (!Number.isInteger(alarmNo) || alarmNo < 0) return fail(res, 400, 'VALIDATION_ERROR', '알람 번호가 올바르지 않습니다.');
    const machine = await prisma.machine.findUnique({ where: { machineId: String(req.body?.machineId ?? '') }, select: { id: true, machineId: true, templateId: true } });
    if (!machine) return fail(res, 404, 'NOT_FOUND', '장비를 찾을 수 없습니다.');
    const category = alarmCategoryOf(undefined, String(req.body?.category ?? '')) ?? '';
    const memo = await prisma.alarmGuideMemo.create({ data: { templateDbId: machine.templateId, machineDbId: machine.id, category, alarmNo, text, createdById: req.user!.id } });
    await createAuditLog({ ...actor(req), action: 'alarmMemo.create', targetType: 'machine', targetId: machine.machineId,
      params: { memoId: memo.id, alarm: category ? guideLabel(category, alarmNo) : alarmNo, text }, result: 'success' });
    res.json({ success: true, data: { id: memo.id } });
  } catch (error) { next(error); }
});

async function findMemo(id: string) {
  return prisma.alarmGuideMemo.findFirst({ where: { id, deletedAt: null }, include: { machine: { select: { machineId: true } } } });
}

router.put('/memos/:id', authenticate, MEMO_WRITERS, async (req, res, next) => {
  try {
    const text = memoText(req.body?.text);
    if (!text) return fail(res, 400, 'VALIDATION_ERROR', `메모를 ${MAX_MEMO_LENGTH}자 이내로 입력하세요.`);
    const memo = await findMemo(req.params.id);
    if (!memo) return fail(res, 404, 'NOT_FOUND', '메모를 찾을 수 없습니다.');
    if (!memoPermissions(req.user!, memo.createdById).canEdit) return fail(res, 403, 'FORBIDDEN', '메모는 작성한 본인만 수정할 수 있습니다.');
    await prisma.alarmGuideMemo.update({ where: { id: memo.id }, data: { text, updatedById: req.user!.id, updatedAt: new Date() } });
    await createAuditLog({ ...actor(req), action: 'alarmMemo.update', targetType: 'machine', targetId: memo.machine?.machineId ?? '',
      params: { memoId: memo.id, alarm: memo.category ? guideLabel(memo.category, memo.alarmNo) : memo.alarmNo, before: memo.text, text }, result: 'success' });
    res.json({ success: true, data: { id: memo.id } });
  } catch (error) { next(error); }
});

router.delete('/memos/:id', authenticate, MEMO_WRITERS, async (req, res, next) => {
  try {
    const memo = await findMemo(req.params.id);
    if (!memo) return fail(res, 404, 'NOT_FOUND', '메모를 찾을 수 없습니다.');
    if (!memoPermissions(req.user!, memo.createdById).canDelete) return fail(res, 403, 'FORBIDDEN', '메모는 작성한 본인, 대표 관리자, 본사 엔지니어만 삭제할 수 있습니다.');
    await prisma.alarmGuideMemo.update({ where: { id: memo.id }, data: { deletedById: req.user!.id, deletedAt: new Date() } });
    await createAuditLog({ ...actor(req), action: 'alarmMemo.delete', targetType: 'machine', targetId: memo.machine?.machineId ?? '',
      params: { memoId: memo.id, alarm: memo.category ? guideLabel(memo.category, memo.alarmNo) : memo.alarmNo, text: memo.text }, result: 'success' });
    res.json({ success: true, data: { deleted: true } });
  } catch (error) { next(error); }
});

// ── 목록 보기·내보내기·가져오기 (범위: common 또는 템플릿 DB id) ──
router.get('/:scope/items', authenticate, HQ, async (req, res, next) => {
  try {
    const scope = await resolveScope(req.params.scope);
    if (!scope) return fail(res, 404, 'NOT_FOUND', '목록을 찾을 수 없습니다.');
    res.json({ success: true, data: { scope: scope.scopeKey, kind: scope.kind, name: scope.name, items: await listGuides(scope.scopeKey) } });
  } catch (error) { next(error); }
});

router.get('/:scope/export', authenticate, HQ, async (req, res, next) => {
  try {
    const scope = await resolveScope(req.params.scope);
    if (!scope) return fail(res, 404, 'NOT_FOUND', '목록을 찾을 수 없습니다.');
    const rows = await listGuides(scope.scopeKey);
    const name = scope.kind === 'common' ? 'FANUC공통알람' : (scope.templateId ?? 'template').replace(/[/\\:*?"<>|]/g, '_');
    sendXlsx(res, await writeGuideWorkbook(scope.kind, rows, `${scope.name} 알람 조치 목록`), `${name}_알람조치.xlsx`);
  } catch (error) { next(error); }
});

router.post('/:scope/import', authenticate, HQ, upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const scope = await resolveScope(req.params.scope);
    if (!scope) return fail(res, 404, 'NOT_FOUND', '목록을 찾을 수 없습니다.');
    if (!req.file) return fail(res, 400, 'VALIDATION_ERROR', '엑셀 파일을 선택하세요.');
    const { rows, errors } = await readGuideWorkbook(req.file.buffer, scope.kind);
    const summary = diffGuides(await listGuides(scope.scopeKey), rows);
    const apply = req.query.apply === '1';
    if (!apply || errors.length) {
      return res.json({ success: true, data: { applied: false, summary, errors: errors.slice(0, 200), errorCount: errors.length } });
    }
    await replaceGuides(scope, rows);
    await createAuditLog({ ...actor(req), action: 'alarmGuide.import', targetType: 'template', targetId: scope.templateId ?? COMMON_SCOPE,
      params: { name: scope.name, fileName: req.file.originalname, ...summary }, result: 'success' });
    res.json({ success: true, data: { applied: true, summary, errors: [], errorCount: 0 } });
  } catch (error) { next(error); }
});

export default router;
