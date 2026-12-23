// Web Push Service — VAPID 기반 푸시 알림 발송
// 알림 설정은 기기(구독)마다 따로 둔다: 받을 장비, 알림 받지 않는 시간(서버 PC 시각 기준).

import webpush from 'web-push';
import { config } from '../config';
import { alarmPushBody, type PushAlarm } from './alarmPush';
import { prisma } from './prisma';

let initialized = false;

function ensureInit() {
  if (initialized) return;
  if (!config.vapid.publicKey || !config.vapid.privateKey) {
    console.warn('[Push] VAPID keys not configured — push notifications disabled');
    return;
  }
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  initialized = true;
}

export interface PushPreference {
  allMachines: boolean;
  machineIds: string[];
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isValidTime = (value: unknown): value is string => typeof value === 'string' && TIME.test(value);
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

/** 알림 받지 않는 시간인가. 끝이 시작보다 이르면 밤을 넘긴다(22:00~07:00). 시작과 끝이 같으면 쉬지 않는다. */
export function isQuietTime(pref: Pick<PushPreference, 'quietEnabled' | 'quietStart' | 'quietEnd'>, now: Date): boolean {
  if (!pref.quietEnabled || !isValidTime(pref.quietStart) || !isValidTime(pref.quietEnd)) return false;
  const start = minutes(pref.quietStart), end = minutes(pref.quietEnd);
  if (start === end) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** 이 기기에 이 장비의 알람을 지금 보낼지. */
export function shouldNotify(pref: PushPreference, machineId: string, now: Date): boolean {
  if (!pref.allMachines && !pref.machineIds.includes(machineId)) return false;
  return !isQuietTime(pref, now);
}

type StoredSubscription = { endpoint: string; p256dh: string; auth: string };

async function deliver(subscriptions: StoredSubscription[], payload: string) {
  const results = await Promise.allSettled(
    subscriptions.map((sub) =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload
      ).catch(async (err: { statusCode?: number }) => {
        // 404/410: 구독 만료 → 삭제
        if (err.statusCode === 404 || err.statusCode === 410) {
          await prisma.pushSubscription.delete({ where: { endpoint: sub.endpoint } }).catch(() => {});
        }
        throw err;
      })
    )
  );
  return {
    sent: results.filter((r) => r.status === 'fulfilled').length,
    failed: results.filter((r) => r.status === 'rejected').length,
  };
}

/** 기기별 설정(받을 장비, 받지 않는 시간)을 지켜 보낸다. 지워졌거나 비활성인 계정이 켠 기기는 보내지 않는다(계정 없는 예전 구독은 보낸다). */
/** 알림을 누르면 열 화면 — 대시보드에서 그 장비 상세보기 카드를 연다(장비 번호만 넣는다). */
export const machineDetailUrl = (machineId: string) => `/?machine=${encodeURIComponent(machineId)}`;

async function sendToSubscribers(machineId: string, kind: string,
  content: { title: string; body: string; tag: string; url?: string; actions?: Array<{ action: string; title: string }> }) {
  ensureInit();
  if (!initialized) return;
  const now = new Date();
  const all = await prisma.pushSubscription.findMany({
    include: { user: { select: { isActive: true, deletedAt: true } } },
  });
  const subscriptions = all.filter((sub) =>
    (!sub.user || (sub.user.isActive && !sub.user.deletedAt)) && shouldNotify(sub, machineId, now));
  if (subscriptions.length === 0) return;
  const payload = JSON.stringify({ ...content, machineId, timestamp: now.toISOString() });
  const { sent, failed } = await deliver(subscriptions, payload);
  if (sent > 0 || failed > 0) {
    console.log(`[Push] ${kind} sent: ${sent} ok, ${failed} failed (skipped ${all.length - subscriptions.length})`);
  }
}

export const pushService = {
  getPublicKey(): string {
    return config.vapid.publicKey;
  },

  isConfigured(): boolean {
    ensureInit();
    return initialized;
  },

  /** 장비 알람 — 제목 "장비명 알람", 내용 "[EX1002] 문구"(계통 표시 없음). */
  async sendAlarmNotification(machineId: string, machineName: string, alarm: PushAlarm): Promise<void> {
    await sendToSubscribers(machineId, 'Alarm', {
      title: `${machineName} 알람`,
      body: alarmPushBody(alarm),
      tag: `alarm-${machineId}`,
      url: machineDetailUrl(machineId),
      actions: [{ action: 'detail', title: '상세보기' }],
    });
  },

  /** 템플릿에 등록한 PMC 신호 메시지 — 제목 "장비명 메시지", 내용 "[번호] 문구"(번호가 없으면 문구만). */
  async sendMachineMessage(machineId: string, machineName: string, messageNo: string, text: string): Promise<void> {
    await sendToSubscribers(machineId, 'Message', {
      title: `${machineName} 메시지`,
      body: messageNo ? `[${messageNo}] ${text}` : text,
      tag: `message-${machineId}-${messageNo || text}`,
      url: machineDetailUrl(machineId),
    });
  },

  /** 설정 화면의 "이 기기로 시험 알림" — 받을 장비·받지 않는 시간과 관계없이 이 기기에만 보낸다. */
  async sendTest(subscription: StoredSubscription): Promise<boolean> {
    ensureInit();
    if (!initialized) return false;
    const payload = JSON.stringify({
      title: '🔔 Smart Thinking Pro 시험 알림',
      body: '이 기기로 알람 푸시 알림이 정상으로 옵니다.',
      machineId: 'test',
      timestamp: new Date().toISOString(),
    });
    const { sent } = await deliver([subscription], payload);
    return sent === 1;
  },
};
