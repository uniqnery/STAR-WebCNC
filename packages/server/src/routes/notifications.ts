// Notification Routes — Web Push 구독 관리
// 알림 설정은 기기(구독 endpoint)마다 따로 둔다. 켠 계정을 함께 저장하고, 그 계정만 설정을 보고 바꾼다.
// endpoint는 기기를 가리키는 값이라 주소(query)가 아니라 본문으로만 받는다.

import { Router, Request, Response } from 'express';
import { authenticate } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { pushService, isValidTime } from '../lib/pushService';

const router = Router();

const DEFAULT_PREFERENCE = { allMachines: true, machineIds: [] as string[], quietEnabled: false, quietStart: '22:00', quietEnd: '07:00' };

type DeviceRow = {
  endpoint: string; p256dh: string; auth: string; userId: string | null;
  allMachines: boolean; machineIds: string[]; quietEnabled: boolean; quietStart: string; quietEnd: string;
};

const preference = (row: DeviceRow) => ({
  allMachines: row.allMachines, machineIds: row.machineIds,
  quietEnabled: row.quietEnabled, quietStart: row.quietStart, quietEnd: row.quietEnd,
});

const endpointOf = (req: Request) => {
  const endpoint = (req.body as { endpoint?: unknown })?.endpoint;
  return typeof endpoint === 'string' && endpoint.startsWith('https://') && endpoint.length <= 2048 ? endpoint : null;
};

/** 이 계정의 기기 구독을 찾는다. 계정 없이 남은 예전 구독은 지금 계정으로 연결한다. 다른 계정 기기는 없는 것으로 본다. */
async function ownDevice(endpoint: string, userId: string): Promise<DeviceRow | null> {
  const row = await prisma.pushSubscription.findUnique({ where: { endpoint } }) as DeviceRow | null;
  if (!row) return null;
  if (row.userId === userId) return row;
  if (row.userId === null) {
    return await prisma.pushSubscription.update({ where: { endpoint }, data: { userId } }) as DeviceRow;
  }
  return null;
}

// VAPID 공개키 — 인증 불필요 (클라이언트 구독 등록에 필요)
router.get('/vapid-public-key', (_req: Request, res: Response) => {
  const publicKey = pushService.getPublicKey();
  if (!publicKey) {
    return res.status(503).json({ success: false, error: { code: 'NOT_CONFIGURED', message: 'Push 미설정' } });
  }
  res.json({ success: true, data: { publicKey } });
});

// 구독 등록 — 같은 기기를 다른 계정이 켜면 설정을 기본값으로 되돌리고 그 계정 기기로 바꾼다.
router.post('/subscribe', authenticate, async (req: Request, res: Response) => {
  try {
    const { subscription } = req.body as {
      subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
    };
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth
      || !subscription.endpoint.startsWith('https://') || subscription.endpoint.length > 2048) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_SUBSCRIPTION' } });
    }
    const userId = req.user!.id;
    const existing = await prisma.pushSubscription.findUnique({ where: { endpoint: subscription.endpoint } }) as DeviceRow | null;
    const keys = { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth };
    const row = existing
      ? await prisma.pushSubscription.update({
        where: { endpoint: subscription.endpoint },
        data: existing.userId && existing.userId !== userId ? { ...keys, userId, ...DEFAULT_PREFERENCE } : { ...keys, userId },
      })
      : await prisma.pushSubscription.create({ data: { endpoint: subscription.endpoint, ...keys, userId } });

    res.json({ success: true, data: preference(row as DeviceRow) });
  } catch (err) {
    console.error('[Notifications] Subscribe error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// 구독 해제 — 이 계정 기기(또는 계정 없는 예전 구독)만 지운다.
router.post('/unsubscribe', authenticate, async (req: Request, res: Response) => {
  try {
    const endpoint = endpointOf(req);
    if (!endpoint) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_ENDPOINT' } });
    }
    await prisma.pushSubscription.deleteMany({ where: { endpoint, OR: [{ userId: req.user!.id }, { userId: null }] } });
    res.json({ success: true });
  } catch (err) {
    console.error('[Notifications] Unsubscribe error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// 이 기기 설정 조회
router.post('/device', authenticate, async (req: Request, res: Response) => {
  try {
    const endpoint = endpointOf(req);
    if (!endpoint) return res.status(400).json({ success: false, error: { code: 'MISSING_ENDPOINT' } });
    const row = await ownDevice(endpoint, req.user!.id);
    if (!row) return res.status(404).json({ success: false, error: { code: 'DEVICE_NOT_REGISTERED', message: '이 기기는 이 계정으로 알림이 켜져 있지 않습니다.' } });
    res.json({ success: true, data: preference(row) });
  } catch (err) {
    console.error('[Notifications] Device read error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// 이 기기 설정 저장
router.put('/device', authenticate, async (req: Request, res: Response) => {
  try {
    const endpoint = endpointOf(req);
    if (!endpoint) return res.status(400).json({ success: false, error: { code: 'MISSING_ENDPOINT' } });
    const body = req.body as Partial<typeof DEFAULT_PREFERENCE>;
    const machineIds = Array.isArray(body.machineIds)
      ? [...new Set(body.machineIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64))]
      : null;
    if (typeof body.allMachines !== 'boolean' || !machineIds || machineIds.length > 500
      || typeof body.quietEnabled !== 'boolean' || !isValidTime(body.quietStart) || !isValidTime(body.quietEnd)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_PREFERENCE', message: '알림 설정 값이 올바르지 않습니다.' } });
    }
    if (!body.allMachines && machineIds.length === 0) {
      return res.status(400).json({ success: false, error: { code: 'NO_MACHINE_SELECTED', message: '받을 장비를 하나 이상 고르세요.' } });
    }
    const row = await ownDevice(endpoint, req.user!.id);
    if (!row) return res.status(404).json({ success: false, error: { code: 'DEVICE_NOT_REGISTERED', message: '이 기기는 이 계정으로 알림이 켜져 있지 않습니다.' } });
    const saved = await prisma.pushSubscription.update({
      where: { endpoint },
      data: { allMachines: body.allMachines, machineIds, quietEnabled: body.quietEnabled, quietStart: body.quietStart, quietEnd: body.quietEnd },
    });
    res.json({ success: true, data: preference(saved as DeviceRow) });
  } catch (err) {
    console.error('[Notifications] Device save error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// 이 기기로 시험 알림
router.post('/device/test', authenticate, async (req: Request, res: Response) => {
  try {
    const endpoint = endpointOf(req);
    if (!endpoint) return res.status(400).json({ success: false, error: { code: 'MISSING_ENDPOINT' } });
    if (!pushService.isConfigured()) return res.status(503).json({ success: false, error: { code: 'NOT_CONFIGURED', message: 'Push 미설정' } });
    const row = await ownDevice(endpoint, req.user!.id);
    if (!row) return res.status(404).json({ success: false, error: { code: 'DEVICE_NOT_REGISTERED', message: '이 기기는 이 계정으로 알림이 켜져 있지 않습니다.' } });
    if (!await pushService.sendTest(row)) {
      return res.status(502).json({ success: false, error: { code: 'PUSH_FAILED', message: '시험 알림을 보내지 못했습니다. 알림을 껐다가 다시 켜 보세요.' } });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[Notifications] Test push error:', err);
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

export default router;
