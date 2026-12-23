// 서버에서 쓰는 알림 감시기 하나 — 템플릿의 알림 설정을 DB에서 읽고, 메시지 알림은 pushService로 보낸다.

import { prisma } from './prisma';
import { pushService } from './pushService';
import { PushAlertMonitor, readPushConfig } from './pushAlerts';

const machineNames = new Map<string, string>();

export const pushAlertMonitor = new PushAlertMonitor(
  async (machineId) => {
    const machine = await prisma.machine.findUnique({
      where: { machineId },
      select: { name: true, isActive: true, template: { select: { pushConfig: true, isActive: true } } },
    });
    if (!machine) return null;
    machineNames.set(machineId, machine.name);
    if (!machine.isActive || !machine.template?.isActive) return null;
    return readPushConfig(machine.template.pushConfig);
  },
  async (machineId, message) => {
    await pushService.sendMachineMessage(machineId, machineNames.get(machineId) ?? machineId, message.messageNo, message.text);
  },
);
