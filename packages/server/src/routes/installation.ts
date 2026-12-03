import { Router } from 'express';
import path from 'node:path';
import { authenticate, requireRole } from '../middleware/auth';
import { prisma } from '../lib/prisma';
const router = Router();
function runtime() {
  if (!process.env.INSTALLATION_ROOT) throw new Error('PACKAGED_INSTALLATION_REQUIRED');
  return require(path.join(process.env.INSTALLATION_ROOT, 'runtime', 'control.cjs')) as {
    status(): Promise<Record<string, unknown>>;
    configure(changes: { connectionMode?: string; cloudflareCamera?: string; connectionRollback?: boolean; externalEnabled?: boolean; externalPort?: number; cloudflareEnabled?: boolean; cloudflareHostname?: string; cloudflareToken?: string }): Promise<Record<string, unknown>>;
    finishConfiguration(id: unknown): Promise<unknown>;
  };
}
router.use(authenticate, requireRole(['HQ_ENGINEER']));
router.get('/', async (_req, res) => {
  if (!process.env.INSTALLATION_ROOT) return res.json({ success: true, data: { supported: false } });
  try {
    const [setup, templates, machines, activeMachines, representative] = await Promise.all([runtime().status(), prisma.template.count({ where: { isActive: true } }), prisma.machine.count(), prisma.machine.count({ where: { isActive: true } }), prisma.user.count({ where: { isRepresentative: true, isActive: true, deletedAt: null } })]);
    return res.json({ success: true, data: { ...setup, templates, machines, activeMachines, representative } });
  } catch { return res.status(503).json({ success: false, error: { code: 'INSTALLATION_STATUS_FAILED', message: '설치 상태를 확인하지 못했습니다.' } }); }
});
router.put('/', async (req, res) => {
  const body = req.body ?? {};
  if (Object.hasOwn(body, 'cncEnabled')) return res.status(400).json({ success: false, error: { code: 'AGENT_AUTOSTART_IS_AUTOMATIC', message: '활성 설비의 Agent는 자동 기동됩니다. 설비 활성 상태는 설비 관리에서 변경하세요.' } });
  if (Object.keys(body).length === 0 || Object.keys(body).some(key => !['externalEnabled', 'externalPort', 'cloudflareEnabled', 'cloudflareHostname', 'cloudflareToken', 'connectionMode', 'cloudflareCamera', 'connectionRollback'].includes(key)) || ['externalEnabled', 'cloudflareEnabled', 'connectionRollback'].some(key => body[key] !== undefined && typeof body[key] !== 'boolean') || (body.externalPort !== undefined && ![443, 8443].includes(body.externalPort))) return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '설정 값을 확인하세요.' } });
  if (['cloudflareHostname','cloudflareToken'].some(key => body[key] !== undefined && (typeof body[key] !== 'string' || body[key].length > (key === 'cloudflareToken' ? 16384 : 261)))) return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '외부 접속 설정 값을 확인하세요.' } });
  if ((body.connectionMode !== undefined && !['local', 'tailscale-private', 'tailscale-public', 'cloudflare'].includes(body.connectionMode)) || (body.cloudflareCamera !== undefined && !['off', 'public'].includes(body.cloudflareCamera)) || (body.connectionRollback && Object.keys(body).length !== 1)) return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '접속 방식 설정을 확인하세요.' } });
  if (body.connectionMode !== undefined && (body.externalEnabled !== undefined || body.cloudflareEnabled !== undefined)) return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: '접속 방식과 이전 개별 설정을 동시에 변경할 수 없습니다.' } });
  try {
    const data = await runtime().configure(body);
    res.once('finish', () => { void runtime().finishConfiguration(data.configurationId).catch(() => undefined); });
    const { cloudflareToken, ...safeChanges } = body;
    await prisma.auditLog.create({ data: { userId: req.user!.id, userRole: req.user!.role, actorDisplayName: req.user!.displayName || req.user!.username, action: 'installation.configure', targetType: 'installation', targetId: 'local', params: { ...safeChanges, ...(cloudflareToken !== undefined ? { cloudflareTokenUpdated: !!cloudflareToken.trim() } : {}) }, result: 'success', ipAddress: req.ip || 'unknown' } });
    return res.json({ success: true, data });
  } catch (error) { const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'INSTALLATION_CONFIGURATION_FAILED'; return res.status(409).json({ success: false, error: { code, message: '설정을 적용하지 못했습니다. 외부 접속 주소·연결 인증정보 및 서버 상태를 확인하세요.' } }); }
});
export default router;
