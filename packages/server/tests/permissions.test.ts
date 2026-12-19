import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';

// These tests use the real routes and JWT middleware, with no CNC, Docker or DB writes.
const dependencies = vi.hoisted(() => ({
  machineFind: vi.fn(), machineList: vi.fn(), machineCount: vi.fn(),
  machineUpdate: vi.fn(), broadcast: vi.fn(), lockChanged: vi.fn(),
  templateFind: vi.fn(), templateList: vi.fn(), templateUpdateMany: vi.fn(), templateAfter: vi.fn(),
  lock: vi.fn(), acquireLock: vi.fn(), extendLock: vi.fn(), lockLog: vi.fn(), userActivity: vi.fn(), sendCommand: vi.fn(), publish: vi.fn(), setStartup: vi.fn(),
  commandCreate: vi.fn(), auditCreate: vi.fn(), auditList: vi.fn(), auditCount: vi.fn(), auditFind: vi.fn(), auditGroup: vi.fn(), wait: vi.fn(),
  machineTemplate: vi.fn(), templateLookup: vi.fn(), pmcGet: vi.fn(),
  productionPolicy: vi.fn(),
  editCacheGet: vi.fn(), editCacheSet: vi.fn(), editCacheSetNX: vi.fn(), editCacheDel: vi.fn(),
  account: vi.fn(), settingFind: vi.fn(), settingUpsert: vi.fn(),
  fileOperations: vi.fn(), fileOperationCreate: vi.fn(), fileOperationUpdate: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => { const prisma = {
  user: { findUnique: dependencies.account, findMany: async () => [] },
  globalSetting: { findUnique: dependencies.settingFind, upsert: dependencies.settingUpsert },
  machine: { findFirst: dependencies.machineFind, findMany: dependencies.machineList, count: dependencies.machineCount, findUnique: dependencies.machineTemplate, update: dependencies.machineUpdate },
  template: { findFirst: dependencies.templateFind, findMany: dependencies.templateList, findUnique: dependencies.templateLookup, updateMany: dependencies.templateUpdateMany, findUniqueOrThrow: dependencies.templateAfter },
  controlLockLog: { create: dependencies.lockLog },
  commandLog: { create: dependencies.commandCreate }, auditLog: { create: dependencies.auditCreate, findMany: dependencies.auditList, count: dependencies.auditCount, findUnique: dependencies.auditFind, groupBy: dependencies.auditGroup },
  productionPolicy: { findFirst: dependencies.productionPolicy },
  templateFileOperation: { findMany: dependencies.fileOperations, create: dependencies.fileOperationCreate, update: dependencies.fileOperationUpdate },
  $transaction: async (operations: any) => typeof operations === 'function' ? operations(prisma) : Promise.all(operations),
}; return { prisma }; });
vi.mock('../src/lib/redis', () => ({ redisService: { getControlLock: dependencies.lock, acquireControlLock: dependencies.acquireLock, extendControlLock: dependencies.extendLock, get: dependencies.editCacheGet, set: dependencies.editCacheSet, setNX: dependencies.editCacheSetNX, del: dependencies.editCacheDel }, REDIS_KEYS: { SCHEDULER_STATE: (id: string) => `scheduler:${id}:state`, SCHEDULER_ROWS: (id: string) => `scheduler:${id}:rows` } }));
vi.mock('../src/lib/mqtt', () => ({ mqttService: { sendCommand: dependencies.sendCommand, publish: dependencies.publish }, TOPICS: { COMMAND_TO: (id: string) => `test/${id}`, SERVER_SCHEDULER: (id: string) => `test/scheduler/${id}` } }));
vi.mock('../src/lib/websocket', () => ({ wsService: { broadcast: dependencies.broadcast, sendUserActivity: dependencies.userActivity, notifyControlLockChanged: dependencies.lockChanged } }));
vi.mock('../src/lib/commandWaiter', () => ({ commandWaiter: { wait: dependencies.wait } }));
vi.mock('../src/lib/templateSync', () => ({ exportTemplateToFile: vi.fn(), templateDirectory: () => 'C:/Star-WebCNC/output/permissions-template-test' }));
vi.mock('../src/lib/windowsStartup', () => ({
  getWindowsStartup: vi.fn(async () => ({ supported: true, enabled: false, serverName: 'test' })),
  setWindowsStartup: dependencies.setStartup,
  WindowsStartupError: class extends Error {},
}));

import machines from '../src/routes/machines';
import templates from '../src/routes/templates';
import settings from '../src/routes/settings';
import audit from '../src/routes/audit';
import users from '../src/routes/users';
import scheduler from '../src/routes/scheduler';
import commands from '../src/routes/commands';
import production from '../src/routes/production';
import { generateAccessToken } from '../src/auth/jwt';
import { errorHandler } from '../src/middleware/error';

let server: Server;
let base: string;
type Endpoint = [method: string, path: string, accepted: number];
const hqOnly: Endpoint[] = [
  ['GET', '/api/machines/next-id', 200],
  ['POST', '/api/machines', 400],
  ['PUT', '/api/machines/missing', 404],
  ['DELETE', '/api/machines/missing', 404],
  ['POST', '/api/templates', 400],
  ['PUT', '/api/templates/missing', 404],
  ['DELETE', '/api/templates/missing', 404],
  ['POST', '/api/templates/missing/reload', 404],
];
const control: Endpoint[] = [
  ['POST', '/api/machines/missing/control/acquire', 404],
  ['POST', '/api/machines/missing/control/extend', 404],
  ['PUT', '/api/machines/missing/offsets', 404],
  ['PUT', '/api/machines/missing/count', 404],
  ['PUT', '/api/machines/missing/tool-life', 404],
];

async function request(method: string, path: string, role?: UserRole, body: object = {}, editSession?: string, isRepresentative = false) {
  dependencies.account.mockResolvedValue({ id: 'test-user', username: 'tester', role, isActive: true, isApproved: true, isRepresentative });
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (editSession) headers['X-Scheduler-Edit-Session'] = editSession;
  if (role) headers.Authorization = `Bearer ${generateAccessToken({ userId: 'test-user', username: 'tester', role })}`;
  return fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body) });
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/machines', machines);
  app.use('/api/templates', templates);
  app.use('/api/settings', settings);
  app.use('/api/audit', audit);
  app.use('/api/users', users);
  app.use('/api/scheduler', scheduler);
  app.use('/api/commands', commands);
  app.use('/api/production', production);
  app.use(errorHandler);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeIdleConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});
beforeEach(() => {
  vi.clearAllMocks();
  const cache = new Map<string, unknown>();
  dependencies.editCacheGet.mockImplementation(async (key: string) => key.endsWith(':interlock-pmc') ? dependencies.pmcGet() : cache.get(key) ?? null);
  dependencies.editCacheSet.mockImplementation(async (key, value) => { cache.set(key, value); });
  dependencies.editCacheSetNX.mockImplementation(async (key, value) => {
    if (cache.has(key)) return false;
    cache.set(key, value);
    return true;
  });
  dependencies.editCacheDel.mockImplementation(async key => { cache.delete(key); });
  dependencies.machineFind.mockResolvedValue(null);
  let storedDuration: number | null = null;
  dependencies.settingFind.mockImplementation(async () => storedDuration === null ? null : { value: storedDuration });
  dependencies.settingUpsert.mockImplementation(async ({ update }) => { storedDuration = update.value; });
  dependencies.templateFind.mockResolvedValue(null);
  dependencies.publish.mockResolvedValue(undefined);
  dependencies.machineList.mockResolvedValue([]);
  dependencies.machineCount.mockResolvedValue(0);
  dependencies.templateList.mockResolvedValue([]);
  dependencies.fileOperations.mockResolvedValue([]);
  dependencies.fileOperationCreate.mockImplementation(async ({ data }) => ({ id: 'operation-test', ...data }));
  dependencies.fileOperationUpdate.mockResolvedValue({});
  dependencies.lock.mockResolvedValue({ ownerId: 'test-user' });
  dependencies.commandCreate.mockResolvedValue({});
  dependencies.auditCreate.mockResolvedValue({});
  dependencies.wait.mockResolvedValue({ status: 'success', result: { beforeValue: .1, value: .12 } });
  dependencies.machineTemplate.mockResolvedValue({ template: { topBarInterlock: { remote: { interlockEnabled: true, fields: [{ enabled: true, pmcAddr: 'X0.1', contact: 'A' }] } } } });
  dependencies.templateLookup.mockResolvedValue({ panelLayout: [], updatedAt: new Date('2026-11-27T00:00:00Z') });
  dependencies.pmcGet.mockResolvedValue({ receivedAt: Date.now(), pmcBits: { 'X0.1': 0 }, signature: '1|X0.1:A' });
  dependencies.productionPolicy.mockResolvedValue(null);
  dependencies.setStartup.mockImplementation(async (enabled: boolean) => ({ supported: true, enabled, serverName: 'test' }));
});

describe('audit log access', () => {
  it.each([
    [UserRole.HQ_ENGINEER, false, 200],
    [UserRole.ADMIN, true, 200],
    [UserRole.ADMIN, false, 403],
    [UserRole.USER, false, 403],
    [undefined, false, 401],
  ])('checks list, detail and statistics for %s (%s)', async (role, representative, status) => {
    dependencies.auditList.mockResolvedValue([]);
    dependencies.auditFind.mockResolvedValue({ id: 'fixture' });
    dependencies.auditGroup.mockResolvedValue([]);
    dependencies.auditCount.mockResolvedValue(0);
    for (const endpoint of ['/api/audit', '/api/audit/fixture', '/api/audit/stats/summary']) {
      expect((await request('GET', endpoint, role, {}, undefined, representative)).status).toBe(status);
    }
    if (status !== 200) {
      expect(dependencies.auditList).not.toHaveBeenCalled();
      expect(dependencies.auditFind).not.toHaveBeenCalled();
      expect(dependencies.auditGroup).not.toHaveBeenCalled();
    }
  });
});

describe('user management access', () => {
  it.each([
    [UserRole.HQ_ENGINEER, false, 200],
    [UserRole.ADMIN, true, 200],
    [UserRole.ADMIN, false, 403],
    [UserRole.USER, false, 403],
    [undefined, false, 401],
  ])('lists subscribers only for HQ and the representative: %s (%s)', async (role, representative, status) => {
    expect((await request('GET', '/api/users', role, {}, undefined, representative)).status).toBe(status);
  });

  it('rejects account changes by a non-representative company admin', async () => {
    for (const [method, path] of [['PATCH', '/api/users/other'], ['POST', '/api/users/other/reset-password'], ['DELETE', '/api/users/other']]) {
      expect((await request(method, path, UserRole.ADMIN, { isApproved: true, confirmUsername: 'other' })).status).toBe(403);
    }
  });
});

describe('scheduler editing and cycle stop', () => {
  const edit = '/api/scheduler/edit-session';
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';

  it('grants one edit session per machine and permits another after save', async () => {
    dependencies.machineTemplate.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
    const start = (session: string) => request('POST', edit, UserRole.ADMIN, { machineId: 'MC-TEST', action: 'start' }, session);
    const [one, two] = await Promise.all([start(first), start(second)]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const owner = one.status === 200 ? first : second;
    const other = owner === first ? second : first;
    expect((await request('POST', '/api/scheduler/rows', UserRole.ADMIN, { machineId: 'MC-TEST' }, other)).status).toBe(409);
    expect((await request('POST', edit, UserRole.ADMIN, { machineId: 'MC-TEST', action: 'finish' }, other)).status).toBe(409);
    expect((await request('POST', edit, UserRole.ADMIN, { machineId: 'MC-TEST', action: 'finish' }, owner)).status).toBe(200);
    expect((await start(other)).status).toBe(200);
  });

  it('routes authorized stop to PAUSE with no lock or interlock check', async () => {
    dependencies.lock.mockResolvedValue(null);
    await dependencies.editCacheSet('scheduler:MC-TEST:state', 'RUNNING');
    const endpoint = '/api/scheduler/pause?machineId=MC-TEST';
    expect((await request('POST', endpoint, UserRole.USER)).status).toBe(403);
    expect((await request('POST', endpoint, UserRole.ADMIN)).status).toBe(200);
    expect(dependencies.lock).not.toHaveBeenCalled();
    expect(dependencies.pmcGet).not.toHaveBeenCalled();
    expect(dependencies.publish).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ type: 'PAUSE' }));
  });

  it('blocks start on a failed interlock before publishing any motion request', async () => {
    dependencies.machineTemplate.mockResolvedValue({
      id: 'db-test', machineId: 'MC-TEST',
      template: { topBarInterlock: { remote: { interlockEnabled: true, fields: [{ enabled: true, pmcAddr: 'X0.1', contact: 'A' }] } } },
    });
    const response = await request('POST', '/api/scheduler/start?machineId=MC-TEST', UserRole.ADMIN);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('INTERLOCK_FAILED');
    expect(dependencies.publish).not.toHaveBeenCalled();
  });
});

describe('control lock timeout', () => {
  it.each([1, 3, 5, 10, undefined])('acquires and extends with shared duration %s', async durationMinutes => {
    dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
    dependencies.machineTemplate.mockResolvedValue({ template: { topBarInterlock: { remote: { interlockEnabled: false, fields: [] } } } });
    dependencies.lock.mockResolvedValue(null);
    dependencies.acquireLock.mockResolvedValue(true);
    dependencies.extendLock.mockResolvedValue(true);
    if (durationMinutes !== undefined) {
      const saved = await request('PUT', '/api/settings/control-lock-duration', UserRole.ADMIN, { minutes: durationMinutes });
      expect(saved.status).toBe(200);
    }
    const current = await request('GET', '/api/settings/control-lock-duration', UserRole.USER);
    expect((await current.json()).data.minutes).toBe(durationMinutes ?? 5);
    const acquired = await request('POST', '/api/machines/MC-TEST/control/acquire', UserRole.ADMIN, { sessionId: 'test', durationMinutes: 10 });
    const seconds = (durationMinutes ?? 5) * 60;
    expect(acquired.status).toBe(200);
    expect((await acquired.json()).data.expiresIn).toBe(seconds);
    expect(dependencies.acquireLock).toHaveBeenCalledWith('MC-TEST', 'test-user', 'tester', 'test', seconds);
    const extended = await request('POST', '/api/machines/MC-TEST/control/extend', UserRole.ADMIN, { durationMinutes: 10 });
    expect(extended.status).toBe(200);
    expect((await extended.json()).data).toEqual({ extended: true, expiresIn: seconds });
    expect(dependencies.extendLock).toHaveBeenCalledWith('MC-TEST', 'test-user', seconds);
    expect(dependencies.lockChanged.mock.calls).toEqual([['MC-TEST'], ['MC-TEST']]);
  });
  it('rejects unsupported and unauthorized setting changes', async () => {
    const endpoint = '/api/settings/control-lock-duration';
    expect((await request('PUT', endpoint, UserRole.ADMIN, { minutes: 2 })).status).toBe(400);
    expect((await request('PUT', endpoint, UserRole.USER, { minutes: 1 })).status).toBe(403);
    expect((await request('GET', endpoint)).status).toBe(401);
    expect(dependencies.settingUpsert).not.toHaveBeenCalled();
  });
});

describe.each([UserRole.USER, UserRole.ADMIN, UserRole.HQ_ENGINEER])('%s permissions', role => {
  it('allows batched daily run-rate reads without sending CNC commands', async () => {
    const response = await request('GET', '/api/machines/daily-run-rates', role);
    expect(response.status).toBe(200);
    expect((await response.json()).data.items).toEqual([]);
    expect(dependencies.sendCommand).not.toHaveBeenCalled();
  });
  it.each([-1, 1.5, 2147483648])('rejects invalid count quantity %s before any CNC command', async value => {
    dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
    const response = await request('PUT', '/api/machines/MC-TEST/count', role, { varNo: 10000, key: 'preset', varType: 'pcode', value });
    expect(response.status).toBe(role === 'USER' ? 403 : 400);
    expect(dependencies.sendCommand).not.toHaveBeenCalled();
  });
  it('allows only ADMIN/HQ to submit production corrections', async () => {
    const response = await request('POST', '/api/production/corrections', role, {});
    expect(response.status).toBe(role === 'USER' ? 403 : 400);
    expect(dependencies.sendCommand).not.toHaveBeenCalled();
  });
  it('restricts MES activation to HQ and exposes standalone mode to all users', async () => {
    const settings = await request('GET', '/api/production/features', role);
    expect(settings.status).toBe(200); expect((await settings.json()).data.mesEnabled).toBe(false);
    const changed = await request('PUT', '/api/production/features', role, {});
    expect(changed.status).toBe(role === 'HQ_ENGINEER' ? 400 : 403);
    const assignment = await request('PUT', '/api/production/assignments/MC-TEST', role, { workOrderId: null });
    expect(assignment.status).toBe(403);
    expect(dependencies.auditCreate).not.toHaveBeenCalled();
  });
  it('blocks acquisition and PMC output when the interlock fails, including an existing owner', async () => {
    dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST', templateId: 'template-test' });
    const acquire = await request('POST', '/api/machines/MC-TEST/control/acquire', role, { sessionId: 'test' });
    expect(acquire.status).toBe(role === UserRole.USER ? 403 : 409);
    const output = await request('POST', '/api/commands/MC-TEST', role, { command: 'PMC_WRITE', params: { address: 'R1.0', value: 1 } });
    expect(output.status).toBe(role === UserRole.USER ? 403 : 409);
    expect(dependencies.sendCommand).not.toHaveBeenCalled();
    expect(dependencies.commandCreate).not.toHaveBeenCalled();
  });
  it.each(hqOnly)('%s %s requires HQ', async (method, path, accepted) => {
    const response = await request(method, path, role);
    expect(response.status).toBe(role === UserRole.HQ_ENGINEER ? accepted : 403);
    if (role !== UserRole.HQ_ENGINEER) {
      expect((await response.json()).error.code).toBe('FORBIDDEN');
      expect(dependencies.machineFind).not.toHaveBeenCalled();
      expect(dependencies.machineList).not.toHaveBeenCalled();
      expect(dependencies.templateFind).not.toHaveBeenCalled();
    }
  });
  it.each(control)('%s %s blocks USER even with an existing lock', async (method, path, accepted) => {
    const response = await request(method, path, role, { sessionId: 'test-session' });
    expect(response.status).toBe(role === UserRole.USER ? 403 : accepted);
    if (role === UserRole.USER) {
      expect((await response.json()).error.code).toBe('FORBIDDEN');
      expect(dependencies.machineFind).not.toHaveBeenCalled();
      expect(dependencies.lock).not.toHaveBeenCalled();
      expect(dependencies.sendCommand).not.toHaveBeenCalled();
    }
  });
  it.each([true, false])('startup setting %s allows ADMIN and HQ', async enabled => {
    const response = await request('PUT', '/api/settings/windows-startup', role, { enabled });
    expect(response.status).toBe(role === UserRole.USER ? 403 : 200);
    if (role === UserRole.USER) expect(dependencies.setStartup).not.toHaveBeenCalled();
    else {
      expect(dependencies.setStartup).toHaveBeenCalledWith(enabled);
      expect((await response.json()).data.enabled).toBe(enabled);
    }
  });
  it('keeps machine and template reads available', async () => {
    expect((await request('GET', '/api/machines', role)).status).toBe(200);
    expect((await request('GET', '/api/templates', role)).status).toBe(200);
  });
  it.each(['offsets', 'count', 'tool-life'])('audits %s writes without a control lock', async endpoint => {
    dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
    const body = endpoint === 'offsets' ? { path: 1, no: 3, axis: 'X', value: .12, additiveDelta: .02 } : { varNo: 10001, value: 20, key: 'count', varType: 'pcode' };
    const response = await request('PUT', `/api/machines/MC-TEST/${endpoint}`, role, body);
    expect(response.status).toBe(role === UserRole.USER ? 403 : 200);
    expect(dependencies.lock).not.toHaveBeenCalled();
    if (role !== UserRole.USER) {
      expect(dependencies.auditCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'test-user', userRole: role, result: 'pending' }) }));
      expect(dependencies.sendCommand).toHaveBeenCalledOnce();
      if (endpoint === 'offsets') expect(dependencies.sendCommand.mock.calls[0][3]).toHaveProperty('additiveDelta', .02);
    } else expect(dependencies.sendCommand).not.toHaveBeenCalled();
  });
});

it.each([...hqOnly, ...control])('rejects unauthenticated %s %s', async (method, path) => {
  expect((await request(method, path)).status).toBe(401);
});
it('rejects unauthenticated startup changes', async () => {
  expect((await request('PUT', '/api/settings/windows-startup', undefined, { enabled: true })).status).toBe(401);
  expect(dependencies.setStartup).not.toHaveBeenCalled();
});

it('reports applied and pending machines separately after a partial template reload', async () => {
  dependencies.templateFind.mockResolvedValue({ id: 'template-id', templateId: 'tool-template', updatedAt: new Date('2026-11-27T00:00:00Z'), machines: [{ machineId: 'MC-2' }, { machineId: 'MC-3' }] });
  dependencies.wait.mockResolvedValueOnce({ status: 'success', result: { templateId: 'tool-template' } }).mockRejectedValueOnce(new Error('timeout'));
  const response = await request('POST', '/api/templates/tool-template/reload', 'HQ_ENGINEER');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, data: { notifiedMachines: ['MC-2'], pendingMachines: ['MC-3'], totalMachines: 2 } });
});

it('does not confirm a reload with a mismatched template acknowledgement', async () => {
  dependencies.templateFind.mockResolvedValue({ id: 'template-id', templateId: 'tool-template', updatedAt: new Date('2026-11-27T00:00:00Z'), machines: [{ machineId: 'MC-2' }] });
  dependencies.wait.mockResolvedValue({ status: 'success', result: { templateId: 'old-template' } });
  const response = await request('POST', '/api/templates/tool-template/reload', 'HQ_ENGINEER');
  expect(await response.json()).toMatchObject({ success: true, data: { notifiedMachines: [], pendingMachines: ['MC-2'] } });
});

it('preserves path and P-code type in tool-life writes and their audit intent', async () => {
  dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
  const response = await request('PUT', '/api/machines/MC-TEST/tool-life', 'ADMIN', { path: 2, varType: 'pcode', varNo: 14040, value: 200 });
  expect(response.status).toBe(200);
  expect(dependencies.sendCommand.mock.calls[0][3]).toMatchObject({ path: 2, varType: 'pcode', varNo: 14040, value: 200 });
  expect(dependencies.auditCreate.mock.calls[0][0].data.params.params).toMatchObject({ path: 2, varType: 'pcode', varNo: 14040, value: 200 });
});

it('rejects unsupported tool-life paths before sending a write', async () => {
  dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-TEST' });
  expect((await request('PUT', '/api/machines/MC-TEST/tool-life', 'ADMIN', { path: 3, varType: 'pcode', varNo: 14040, value: 200 })).status).toBe(400);
  expect(dependencies.sendCommand).not.toHaveBeenCalled();
});

it('requires an editing version before writing a template', async () => {
  dependencies.templateFind.mockResolvedValue({ id: 'template-id', updatedAt: new Date('2026-11-27T00:00:00Z') });
  const response = await request('PUT','/api/templates/template-id','HQ_ENGINEER',{name:'changed'});
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe('TEMPLATE_VERSION_REQUIRED');
  expect(dependencies.templateUpdateMany).not.toHaveBeenCalled();
});

it('atomically rejects a stale editor and keeps the newest tool-life configuration', async () => {
  const latest = {id:'template-id',templateId:'TEST_TEMPLATE',updatedAt:new Date('2026-11-27T00:00:01Z'),toolLifeConfig:{value:'new'}};
  dependencies.templateFind.mockResolvedValue(latest);
  dependencies.templateUpdateMany.mockResolvedValue({count:0});
  const response = await request('PUT','/api/templates/template-id','HQ_ENGINEER',{updatedAt:'2026-11-27T00:00:00Z',toolLifeConfig:{value:'old'}});
  expect(response.status).toBe(409);expect((await response.json()).error.code).toBe('TEMPLATE_CONFLICT');
  expect(latest.toolLifeConfig).toEqual({value:'new'});
  expect(dependencies.templateAfter).not.toHaveBeenCalled();
});

it('allows only one of two concurrent editors with the same base version to save', async () => {
  let current = {id:'template-id',templateId:'TEST_TEMPLATE',name:'before',updatedAt:new Date('2026-11-27T00:00:00Z')};
  dependencies.templateFind.mockImplementation(async()=>current);
  dependencies.templateUpdateMany.mockImplementation(async ({where,data})=>{
    if(where.updatedAt.getTime()!==current.updatedAt.getTime()) return {count:0};
    current={...current,...data};return {count:1};
  });
  dependencies.templateAfter.mockImplementation(async()=>current);
  const responses = await Promise.all(['first','second'].map(name=>request('PUT','/api/templates/template-id','HQ_ENGINEER',{name,expectedUpdatedAt:'2026-11-27T00:00:00Z'})));
  expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  expect(dependencies.templateAfter).toHaveBeenCalledTimes(1);
  expect(['first','second']).toContain(current.name);
});

it('renames a template through its UUID, preserving identity and auditing the edited code', async () => {
  const row = { id: '12345678-1234-4321-8123-123456789012', templateId: 'BEFORE', counterSourceKey: 'BEFORE', updatedAt: new Date('2026-11-27T00:00:00Z') };
  dependencies.templateFind.mockResolvedValue(row);
  dependencies.templateUpdateMany.mockResolvedValue({ count: 1 });
  dependencies.templateAfter.mockResolvedValue({ ...row, templateId: 'AFTER' });
  const response = await request('PUT', '/api/templates/' + row.id, 'HQ_ENGINEER', { templateId: 'AFTER', counterSourceKey: 'injected', expectedUpdatedAt: row.updatedAt });
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({ id: row.id, templateId: 'AFTER', counterSourceKey: 'BEFORE' });
  expect(dependencies.templateUpdateMany.mock.calls[0][0].data).not.toHaveProperty('counterSourceKey');
  expect(dependencies.auditCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'template.rename', params: { previousId: 'BEFORE', nextId: 'AFTER' } }) }));
});

it('leaves the original template unchanged if a linked old Agent cannot confirm stable identity', async () => {
  dependencies.templateFind.mockResolvedValue({ id: 'test', templateId: 'BEFORE', counterSourceKey: 'BEFORE', updatedAt: new Date('2026-11-27T00:00:00Z') });
  dependencies.machineList.mockResolvedValue([{ machineId: 'MC-002' }]);
  dependencies.wait.mockResolvedValue({ status: 'success', result: { templateId: 'BEFORE' } });
  const response = await request('PUT', '/api/templates/test', 'HQ_ENGINEER', { templateId: 'AFTER', expectedUpdatedAt: '2026-11-27T00:00:00Z' });
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe('AGENT_TEMPLATE_IDENTITY_REQUIRED');
  expect(dependencies.templateUpdateMany).not.toHaveBeenCalled();
});

it('does not report an obsolete revision as applied after another editor saved during reload', async () => {
  dependencies.templateFind.mockResolvedValue({ id: 'test', templateId: 'CODE', updatedAt: new Date('2026-11-27T00:00:00Z'), machines: [{ machineId: 'MC-002' }] });
  dependencies.templateLookup.mockResolvedValue({ updatedAt: new Date('2026-11-27T00:00:01Z') });
  dependencies.wait.mockResolvedValue({ status: 'success', result: { templateId: 'CODE' } });
  const response = await request('POST', '/api/templates/test/reload', 'HQ_ENGINEER');
  expect((await response.json()).data).toMatchObject({ notifiedMachines: [], pendingMachines: ['MC-002'] });
});

it('notifies connected screens after a machine rename without sending CNC commands', async () => {
  dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-001', name: 'old' });
  dependencies.machineUpdate.mockResolvedValue({ id: 'db-test', machineId: 'MC-001', name: 'SR-20R4A' });
  const response = await request('PUT', '/api/machines/MC-001', 'HQ_ENGINEER', { name: 'SR-20R4A' });
  expect(response.status).toBe(200);
  expect(dependencies.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'machine_changed', payload: { machineId: 'MC-001' } }));
  expect(dependencies.sendCommand).not.toHaveBeenCalled();
});

it('does not announce a machine rename when the database save failed', async () => {
  dependencies.machineFind.mockResolvedValue({ id: 'db-test', machineId: 'MC-001' });
  dependencies.machineUpdate.mockRejectedValueOnce(new Error('test save failure'));
  expect((await request('PUT', '/api/machines/MC-001', 'HQ_ENGINEER', { name: 'new' })).status).toBe(500);
  expect(dependencies.broadcast).not.toHaveBeenCalled();
});
