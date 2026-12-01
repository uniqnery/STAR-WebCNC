import { beforeEach, expect, it, vi } from 'vitest';
import { templateCode, templateFilenameKey, templateReferenceWhere } from '../src/lib/templateIdentityRules';
const deps = vi.hoisted(() => ({ machines: vi.fn(), wait: vi.fn(), publish: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: { machine: { findMany: deps.machines } } }));
vi.mock('../src/lib/mqtt', () => ({ mqttService: { publish: deps.publish }, TOPICS: { COMMAND_TO: (id: string) => id } }));
vi.mock('../src/lib/commandWaiter', () => ({ commandWaiter: { wait: deps.wait } }));
import { assertAgentsSupportTemplateRename } from '../src/lib/templateAgentIdentity';
const template = { id: '12345678-1234-4321-8123-123456789012', templateId: 'SR-20 J2B', counterSourceKey: 'legacy-code' };
beforeEach(() => { vi.resetAllMocks(); deps.machines.mockResolvedValue([{ machineId: 'MC-002' }]); deps.publish.mockResolvedValue(undefined); });
it.each(['', '../x', 'x/y', 'x\\y', 'x?', 'NUL', 'CON.json', 'LPT1', 'FALLBACK_TEMPLATE', 'x.', 'a#b', 'a%b', 'x\nq', 'x'.repeat(129), template.id])('rejects unsafe or ambiguous code %s', code => {
  expect(() => templateCode(code)).toThrow();
});
it('normalizes a readable code and distinguishes UUID references from editable codes', () => {
  expect(templateCode('  SR-20 J2B  ')).toBe('SR-20 J2B');
  expect(templateCode('\u1100\u1161')).toBe('가');
  expect(templateReferenceWhere(template.id)).toEqual({ id: template.id });
  expect(templateReferenceWhere(template.templateId)).toEqual({ templateId: template.templateId });
  expect(templateFilenameKey('Name')).toBe(templateFilenameKey('name'));
  expect(templateFilenameKey('old/a')).toBe(templateFilenameKey('old_a'));
});
it.each([
  { status: 'success', result: { templateId: template.templateId } },
  { status: 'success', result: { identityVersion: 1, id: template.id, counterSourceKey: 'wrong', stableReference: true } },
  { status: 'success', result: { identityVersion: 1, id: template.id, counterSourceKey: template.counterSourceKey, stableReference: false } },
  { status: 'error' },
])('blocks rename before any DB change for unsupported or mismatched Agent replies', async reply => {
  deps.wait.mockResolvedValue(reply);
  await expect(assertAgentsSupportTemplateRename(template)).rejects.toMatchObject({ code: 'AGENT_TEMPLATE_IDENTITY_REQUIRED' });
});
it('blocks an offline Agent and accepts a matching stable identity', async () => {
  deps.wait.mockRejectedValueOnce(new Error('timeout'));
  await expect(assertAgentsSupportTemplateRename(template)).rejects.toMatchObject({ statusCode: 409 });
  deps.wait.mockResolvedValue({ status: 'success', result: { identityVersion: 1, id: template.id, counterSourceKey: template.counterSourceKey, stableReference: true } });
  await expect(assertAgentsSupportTemplateRename(template)).resolves.toBeUndefined();
  expect(deps.publish.mock.calls[1][1].command).toBe('GET_TEMPLATE_IDENTITY');
});
it('allows unassigned templates without contacting CNC or MQTT', async () => {
  deps.machines.mockResolvedValue([]);
  await assertAgentsSupportTemplateRename(template);
  expect(deps.publish).not.toHaveBeenCalled();
});
