import { prisma } from './prisma';
import { mqttService, TOPICS } from './mqtt';
import { commandWaiter } from './commandWaiter';
import { randomUUID } from 'node:crypto';
import { AppError } from '../middleware/error';
export async function assertAgentsSupportTemplateRename(template: { id: string; templateId: string; counterSourceKey: string }) {
  const machines = await prisma.machine.findMany({ where: { templateId: template.id, isActive: true }, select: { machineId: true } });
  const failures: string[] = [];
  await Promise.all(machines.map(async machine => {
    const correlationId = `identity-${randomUUID()}`;
    try {
      const pending = commandWaiter.wait(correlationId, 10000); void pending.catch(() => undefined);
      await mqttService.publish(TOPICS.COMMAND_TO(machine.machineId), { command: 'GET_TEMPLATE_IDENTITY', correlationId, machineId: machine.machineId,
        params: { templateId: template.templateId }, timestamp: new Date().toISOString() });
      const reply = await pending;
      const result = reply.result as { identityVersion?: number; id?: string; counterSourceKey?: string; stableReference?: boolean } | undefined;
      if (reply.status !== 'success' || result?.identityVersion !== 1 || result.id !== template.id || result.counterSourceKey !== template.counterSourceKey || !result.stableReference)
        throw new Error('IDENTITY_NOT_SUPPORTED');
    } catch { failures.push(machine.machineId); }
  }));
  if (failures.length) throw new AppError(409, 'AGENT_TEMPLATE_IDENTITY_REQUIRED', `ID 변경 전 Agent의 고정 식별키 지원·연결을 확인해야 합니다: ${failures.join(', ')}. 아직 ID는 변경하지 않았습니다.`);
}
