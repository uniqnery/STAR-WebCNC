// Settings Routes — 시스템 전역 설정 관리

import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { getWindowsStartup, setWindowsStartup, WindowsStartupError } from '../lib/windowsStartup';
import installationRoutes from './installation';
import { INITIAL_OPERATOR_CODE } from '../auth/companyRegistration';

import { asyncHandler } from '../middleware/error';
import { CONTROL_LOCK_DURATION_KEY, getControlLockDuration, isControlLockDuration } from '../lib/controlLockSettings';

import { factoryPersonalViewSchema, factoryStudioSchema } from '../lib/factoryStudioSchema';

const router = Router();

const screenThemeKey = (userId: string) => `account.screenTheme.${userId}`;
const screenThemes = ['current', 'dark', 'violet'] as const;
const isScreenTheme = (value: unknown): value is typeof screenThemes[number] =>
  screenThemes.includes(value as typeof screenThemes[number]);

router.get('/screen-theme', authenticate, asyncHandler(async (req, res) => {
  const saved = await prisma.globalSetting.findUnique({
    where: { key: screenThemeKey(req.user!.id) },
    select: { value: true },
  });
  res.json({ success: true, data: { theme: isScreenTheme(saved?.value) ? saved.value : 'dark' } });
}));

router.put('/screen-theme', authenticate, asyncHandler(async (req, res) => {
  const theme = req.body?.theme;
  if (!isScreenTheme(theme)) {
    res.status(400).json({ success: false, error: { code: 'INVALID_THEME', message: '화면 테마를 선택해 주세요.' } });
    return;
  }
  const key = screenThemeKey(req.user!.id);
  const updatedBy = req.user!.username;
  await prisma.globalSetting.upsert({
    where: { key },
    update: { value: theme, updatedBy },
    create: { key, value: theme, updatedBy },
  });
  res.json({ success: true, data: { theme } });
}));

const factoryViewKey = (userId: string) => `account.factoryView.${userId}`;

router.get('/factory-view', authenticate, asyncHandler(async (req, res) => {
  const saved = await prisma.globalSetting.findUnique({ where: { key: factoryViewKey(req.user!.id) }, select: { value: true } });
  const parsed = factoryPersonalViewSchema.safeParse(saved?.value);
  res.json({ success: true, data: { view: parsed.success ? parsed.data : null } });
}));

router.put('/factory-view', authenticate, asyncHandler(async (req, res) => {
  const parsed = factoryPersonalViewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_FACTORY_VIEW', message: '3D 시점 설정을 확인해 주세요.' } });
    return;
  }
  const key = factoryViewKey(req.user!.id);
  const settings = { value: parsed.data, updatedBy: req.user!.username };
  await prisma.globalSetting.upsert({ where: { key }, create: { key, ...settings }, update: settings });
  res.json({ success: true, data: { view: parsed.data } });
}));

router.get('/control-lock-duration', authenticate, asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { minutes: await getControlLockDuration() } });
}));

router.put('/control-lock-duration', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), asyncHandler(async (req, res) => {
  const minutes = req.body?.minutes;
  if (!isControlLockDuration(minutes)) {
    res.status(400).json({ success: false, error: { code: 'INVALID_DURATION', message: '제어권 유지 시간은 1·3·5·10분 중 하나여야 합니다.' } });
    return;
  }
  const updatedBy = req.user!.username;
  await prisma.globalSetting.upsert({
    where: { key: CONTROL_LOCK_DURATION_KEY },
    update: { value: minutes, updatedBy },
    create: { key: CONTROL_LOCK_DURATION_KEY, value: minutes, updatedBy },
  });
  res.json({ success: true, data: { minutes } });
}));
router.use('/installation', installationRoutes);

router.get('/windows-startup', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (_req, res) => {
  try {
    return res.json({ success: true, data: await getWindowsStartup() });
  } catch (error) {
    const failure = error as WindowsStartupError;
    return res.status(503).json({ success: false, error: { code: failure.code, message: failure.message } });
  }
});

router.put('/windows-startup', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '자동 시작 활성화 여부를 지정해 주세요.' } });
  }
  try {
    return res.json({ success: true, data: await setWindowsStartup(req.body.enabled) });
  } catch (error) {
    const failure = error as WindowsStartupError;
    const status = failure.code === 'STARTUP_ADMIN_REQUIRED' ? 403 : failure.code === 'STARTUP_BUSY' ? 409 : 503;
    return res.status(status).json({ success: false, error: { code: failure.code, message: failure.message } });
  }
});

/**
 * GET /api/settings/registration-codes
 * 업체 대표 관리자만 조회. 본사/일반 업체 관리자는 코드 값을 제공하지 않는다.
 */
router.get('/registration-codes', authenticate, requireRole(['ADMIN']), async (
  _req: Request,
  res: Response
) => {
  try {
    if (!_req.user?.isRepresentative || _req.user.actualRole === 'HQ_ENGINEER') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: '대표관리자만 가입 코드를 확인할 수 있습니다.' } });
    const opRow = await prisma.globalSetting.findUnique({ where: { key: 'registration.operatorCode' } });

    return res.json({
      success: true,
      data: {
        operatorCode: (opRow?.value   as string) ?? '',
        initialCodeInUse: opRow?.value === INITIAL_OPERATOR_CODE,
      },
    });
  } catch (error) {
    console.error('Get registration codes error:', error);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '설정 조회 실패' } });
  }
});

/**
 * PUT /api/settings/registration-codes
 * 일반 사용자 가입 코드만 관리한다. 관리자 권한은 사용자 관리에서 지정한다.
 */
router.put('/registration-codes', authenticate, requireRole(['ADMIN']), async (
  req: Request,
  res: Response
) => {
  try {
    if (!req.user?.isRepresentative || req.user.actualRole === 'HQ_ENGINEER') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: '대표관리자만 가입 코드를 변경할 수 있습니다.' } });
    const operatorCode = typeof req.body?.operatorCode === 'string' ? req.body.operatorCode.trim() : '';
    const updatedBy = req.user?.username ?? 'unknown';
    if (Object.keys(req.body ?? {}).some(key => key !== 'operatorCode') || operatorCode.length < 4 || operatorCode.length > 128
      || operatorCode === process.env.HQ_REGISTRATION_CODE) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '가입 코드를 4~128자로 입력하세요.' } });
    }
    await prisma.$transaction(async tx => {
      await tx.globalSetting.upsert({ where: { key: 'registration.operatorCode' }, update: { value: operatorCode, updatedBy },
        create: { key: 'registration.operatorCode', value: operatorCode, updatedBy } });
      await tx.auditLog.create({ data: { userId: req.user!.id, actorDisplayName: req.user!.displayName || updatedBy, userRole: req.user!.role,
        action: 'users.registration_code_change', targetType: 'setting', targetId: 'registration.operatorCode', result: 'success', ipAddress: req.ip ?? 'unknown' } });
    });

    return res.json({ success: true, data: { initialCodeInUse: operatorCode === INITIAL_OPERATOR_CODE } });
  } catch (error) {
    console.error('Update registration codes error:', error);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '설정 저장 실패' } });
  }
});

/**
 * GET /api/settings/factory-layout
 * 공장 레이아웃 데이터 조회 (로그인 사용자 누구나)
 */
router.get('/factory-layout', authenticate, async (
  _req: Request,
  res: Response
) => {
  try {
    const row = await prisma.globalSetting.findUnique({ where: { key: 'factory.layout' } });
    if (!row) {
      return res.json({ success: true, data: null });
    }
    return res.json({ success: true, data: JSON.parse(row.value as string) });
  } catch (error) {
    console.error('Get factory-layout error:', error);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '레이아웃 조회 실패' } });
  }
});

/**
 * PUT /api/settings/factory-layout
 * 공장 레이아웃 데이터 저장 (ADMIN/HQ_ENGINEER만)
 */
router.put('/factory-layout', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (
  req: Request,
  res: Response
) => {
  try {
    const layout = req.body;
    if (!layout || typeof layout !== 'object') {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '유효하지 않은 레이아웃 데이터' } });
    }
    const updatedBy = req.user?.username ?? 'unknown';
    await prisma.globalSetting.upsert({
      where:  { key: 'factory.layout' },
      update: { value: JSON.stringify(layout), updatedBy },
      create: { key: 'factory.layout', value: JSON.stringify(layout), updatedBy },
    });
    return res.json({ success: true });
  } catch (error) {
    console.error('Save factory-layout error:', error);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: '레이아웃 저장 실패' } });
  }
});

const STUDIO_KEY = 'factory.studio.v1';

router.get('/factory-studio', authenticate, asyncHandler(async (_req, res) => {
  const row = await prisma.globalSetting.findUnique({ where: { key: STUDIO_KEY } });
  res.json({ success: true, data: row ? factoryStudioSchema.parse(typeof row.value === 'string' ? JSON.parse(row.value) : row.value) : null });
}));

router.put('/factory-studio', authenticate, requireRole(['HQ_ENGINEER']), asyncHandler(async (req, res) => {
  const parsed = factoryStudioSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_LAYOUT', message: parsed.error.issues[0]?.message } });
    return;
  }
  const row = await prisma.globalSetting.findUnique({ where: { key: STUDIO_KEY } });
  const previous = row ? factoryStudioSchema.parse(typeof row.value === 'string' ? JSON.parse(row.value) : row.value) : null;
  const conflict = () => res.status(409).json({
    success: false, error: { code: 'LAYOUT_CHANGED', message: '다른 편집자가 변경했습니다. 저장본을 다시 열어 주세요.' },
  });
  if ((previous?.revision ?? 0) !== parsed.data.revision) { conflict(); return; }
  const deviceIds = parsed.data.factory.placements.flatMap(item => item.deviceId ? [item.deviceId] : []);
  if (deviceIds.length) {
    const count = await prisma.machine.count({ where: { isActive: true, machineId: { in: deviceIds } } });
    if (count !== deviceIds.length) {
      res.status(400).json({ success: false, error: { code: 'UNKNOWN_MACHINE', message: '등록된 설비만 연결할 수 있습니다.' } });
      return;
    }
  }
  const saved = { ...parsed.data, revision: parsed.data.revision + 1 };
  const record = { value: JSON.stringify(saved), updatedBy: req.user!.username };
  if (row) {
    if (typeof row.value !== 'string') throw new Error('Unexpected Factory Studio storage format');
    const result = await prisma.globalSetting.updateMany({ where: { key: STUDIO_KEY, value: { equals: row.value } }, data: record });
    if (!result.count) { conflict(); return; }
  } else {
    try { await prisma.globalSetting.create({ data: { key: STUDIO_KEY, ...record } }); }
    catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 'P2002') { conflict(); return; }
      throw error;
    }
  }
  res.json({ success: true, data: saved });
}));

export default router;
