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
it('ignores a pmcMessages list left in older files and never writes it', async () => {
  const old = { ...source, pmcMessages: [{ id: 'legacy', pmcAddr: 'A209.5', message: '예전 등록 메시지' }] };
  await write(old); await sync.syncTemplatesFromFiles();
  expect(state.upsert).toHaveBeenCalledTimes(1);
  expect(state.upsert.mock.lastCall![0].create).not.toHaveProperty('pmcMessages');
  await write(old); await sync.syncTemplatesFromFiles();
  expect(state.upsert.mock.lastCall![0].update).not.toHaveProperty('pmcMessages');
});
it('round-trips every file field through export, new import and repeat startup', async () => {
  await sync.exportTemplateToFile({ ...source, pmcMessages: [{ id: 'x', pmcAddr: 'A1.0', message: 'x' }] }); state.rows.clear();
  await sync.syncTemplatesFromFiles(); await sync.syncTemplatesFromFiles();
  const stored = state.rows.get(source.templateId);
  const exported = JSON.parse(await fs.readFile(path.join(folder, source.templateId + '.json'), 'utf8'));
  expect(exported).not.toHaveProperty('pmcMessages');
  for (const [key, value] of Object.entries(exported)) {
    expect(stored, 'import coverage for exported ' + key).toHaveProperty(key);
    expect(stored[key], 'round trip ' + key).toEqual(value);
  }
});
it('keeps required-field validation for template files', async () => {
  const broken = { ...source }; delete broken.axisConfig;
  const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try { await write(broken); await sync.syncTemplatesFromFiles(); expect(state.upsert).not.toHaveBeenCalled(); }
  finally { logs.mockRestore(); }
});