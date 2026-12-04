import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const state = vi.hoisted(() => ({ rows: new Map<string, any>(), upsert: vi.fn(), pending: vi.fn(), findMany: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: { templateFileOperation: { findMany: state.pending }, template: { upsert: state.upsert, findMany: state.findMany } } }));
let folder: string;
let sync: typeof import('../src/lib/templateSync');
let source: any;
beforeEach(async () => {
  vi.resetModules(); state.rows.clear(); vi.clearAllMocks();
  folder = path.resolve('output', 'template-messages-' + randomUUID());
  await fs.mkdir(folder, { recursive: true }); vi.stubEnv('TEMPLATES_DIR', folder);
  state.pending.mockResolvedValue([]);
  state.findMany.mockImplementation(async () => [...state.rows.values()]);
  state.upsert.mockImplementation(async (query: any) => {
    const previous = state.rows.get(query.where.templateId);
    const row = { ...(previous ?? { id: 'stable-uuid', counterSourceKey: 'stable-source-key' }), ...(previous ? query.update : query.create) };
    state.rows.set(query.where.templateId, row); return row;
  });
  source = JSON.parse(await fs.readFile('templates/SR-20J2B_FANUC_31i-B_V1.json', 'utf8'));
  sync = await import('../src/lib/templateSync');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (!folder.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe fixture path');
  await fs.rm(folder, { recursive: true, force: true });
});
const write = async (data: any) => fs.writeFile(path.join(folder, 'fixture.json'), JSON.stringify(data));
it('imports all five PMC messages from a real template on create and update', async () => {
  await write(source); await sync.syncTemplatesFromFiles();
  expect(source.pmcMessages).toHaveLength(5);
  expect(state.rows.get(source.templateId).pmcMessages).toEqual(source.pmcMessages);
  const changed = [{ id: 'custom', pmcAddr: 'R1.0', message: '교체한 메시지' }];
  await write({ ...source, pmcMessages: changed }); await sync.syncTemplatesFromFiles();
  expect(state.rows.get(source.templateId)).toMatchObject({ id: 'stable-uuid', counterSourceKey: 'stable-source-key', pmcMessages: changed });
});
it('round-trips every file field through export, new import and repeat startup', async () => {
  await sync.exportTemplateToFile(source); state.rows.clear();
  await sync.syncTemplatesFromFiles(); await sync.syncTemplatesFromFiles();
  const stored = state.rows.get(source.templateId);
  const exported = JSON.parse(await fs.readFile(path.join(folder, source.templateId + '.json'), 'utf8'));
  for (const [key, value] of Object.entries(exported)) {
    expect(stored, 'import coverage for exported ' + key).toHaveProperty(key);
    expect(stored[key], 'round trip ' + key).toEqual(value);
  }
  expect(stored.pmcMessages).toEqual(source.pmcMessages);
});
it('preserves existing PMC messages when a legacy file omits the field', async () => {
  await write(source); await sync.syncTemplatesFromFiles();
  const old = { ...source, name: '구형 파일 수정' }; delete old.pmcMessages;
  await write(old); await sync.syncTemplatesFromFiles();
  expect(state.rows.get(source.templateId)).toMatchObject({ name: '구형 파일 수정', pmcMessages: source.pmcMessages });
  expect(state.upsert.mock.lastCall![0].update).not.toHaveProperty('pmcMessages');
});
it('uses an empty list for a new legacy template and honors an explicit empty list on update', async () => {
  const old = { ...source }; delete old.pmcMessages;
  await write(old); await sync.syncTemplatesFromFiles(); expect(state.rows.get(source.templateId).pmcMessages).toEqual([]);
  await write(source); await sync.syncTemplatesFromFiles();
  await write({ ...source, pmcMessages: [] }); await sync.syncTemplatesFromFiles();
  expect(state.rows.get(source.templateId).pmcMessages).toEqual([]);
});
it('keeps unrelated required-field validation for legacy files', async () => {
  const legacy = { ...source }; delete legacy.pmcMessages; delete legacy.axisConfig;
  const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try { await write(legacy); await sync.syncTemplatesFromFiles(); expect(state.upsert).not.toHaveBeenCalled(); }
  finally { logs.mockRestore(); }
});
it('preserves existing editor draft rows without adding new address/text restrictions', async () => {
  const draft = [{ id: 'draft', pmcAddr: '', message: '' }];
  await write({ ...source, pmcMessages: draft }); await sync.syncTemplatesFromFiles();
  expect(state.rows.get(source.templateId).pmcMessages).toEqual(draft);
});
it.each([null, {}, 'bad', [null], [{ id: 1, pmcAddr: 'R1.0', message: 'bad id' }], [{ id: 'x', pmcAddr: {}, message: 'bad address type' }], [{ id: 'x', pmcAddr: 'R1.0', message: {} }]])('rejects malformed PMC lists before DB writes: %j', async pmcMessages => {
  state.rows.set(source.templateId, { ...source });
  const before = structuredClone(state.rows.get(source.templateId));
  const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await write({ ...source, name: 'must-not-save', pmcMessages }); await sync.syncTemplatesFromFiles();
    expect(state.upsert).not.toHaveBeenCalled(); expect(state.rows.get(source.templateId)).toEqual(before);
    expect(logs).toHaveBeenCalled();
  } finally { logs.mockRestore(); }
});
