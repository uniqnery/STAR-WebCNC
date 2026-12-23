// 알람 푸시 — 장비마다 첫 알람만 바로 보낸다. 그 알람이 해제되기 전까지 같은 장비의 추가 알람은 보내지 않는다.
// 첫 알람을 보내지 못했으면(알림 조건 불만족 등) 다음 알람이 다시 첫 알람이 된다. 상태는 서버 메모리에만 둔다.

export interface PushAlarm {
  alarmNo: number;
  alarmMsg: string;
  category?: string;
}

/** 화면과 같은 알람 표시: 구분이 있으면 EX1002·OT0501, 없으면 번호만. */
export function alarmLabel(alarm: Pick<PushAlarm, 'alarmNo' | 'category'>): string {
  return alarm.category ? `${alarm.category}${String(alarm.alarmNo).padStart(4, '0')}` : String(alarm.alarmNo);
}

/** 푸시 내용: "[OT0501] 문구". 에이전트가 붙인 계통 표시([PATH2], [PATH1,2])는 뺀다. */
export function alarmPushBody(alarm: PushAlarm): string {
  const text = alarm.alarmMsg.replace(/\s*\[PATH[\d,]+\]\s*$/, '').trim();
  return text ? `[${alarmLabel(alarm)}] ${text}` : `[${alarmLabel(alarm)}]`;
}

export function createFirstAlarmPush(send: (machineId: string, alarm: PushAlarm) => Promise<boolean>) {
  const notified = new Map<string, number>(); // machineId → 푸시를 보낸(또는 보내는 중인) 첫 알람 번호

  return {
    occurred(machineId: string, alarm: PushAlarm): Promise<void> {
      if (notified.has(machineId)) return Promise.resolve();
      notified.set(machineId, alarm.alarmNo);
      return send(machineId, alarm).then(
        (ok) => { if (!ok && notified.get(machineId) === alarm.alarmNo) notified.delete(machineId); },
        () => { if (notified.get(machineId) === alarm.alarmNo) notified.delete(machineId); },
      );
    },
    cleared(machineId: string, alarmNo: number) {
      if (notified.get(machineId) === alarmNo) notified.delete(machineId);
    },
  };
}
