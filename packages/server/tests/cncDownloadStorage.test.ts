import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), broadcast: vi.fn(), toMachine: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: { fileOperationHistory: { findFirst: mocks.find, update: mocks.update } } }));
vi.mock('../src/lib/websocket', () => ({ wsService: { broadcast: mocks.broadcast, broadcastToMachine: mocks.toMachine } }));
import { completeCncDownload } from '../src/lib/fileOperationHistory';

const input = {
  machineId: 'MC-TEST', correlationId: 'xfer-test', status: 'success',
  result: { fileName: 'O1234.nc', content: 'O1234 test', pathNo: 2 },
};
const row = { id: 'test', machineCode: 'MC-TEST', status: 'PENDING', startedAt: new Date() };
let folder: string;
beforeEach(async () => {
  vi.resetAllMocks();
  folder = await mkdtemp(path.join(tmpdir(), 'stp-download-test-'));
  mocks.find.mockResolvedValue(row);
  mocks.update.mockImplementation(async ({data}) => ({...row,...data}));
});
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

it.each(['command-uuid', 'preview-test'])('does not save content returned by %s', async correlationId => {
  expect(await completeCncDownload({...input,correlationId},folder)).toBe(false);
  expect(mocks.find).not.toHaveBeenCalled();
  expect(await readdir(folder)).toEqual([]);
});
it('ignores a result with no matching transfer history', async () => {
  mocks.find.mockResolvedValue(null);
  expect(await completeCncDownload(input,folder)).toBe(false);
  expect(await readdir(folder)).toEqual([]);
});
it('saves a requested transfer and records successful disk write and PATH2 suffix', async () => {
  expect(await completeCncDownload(input,folder)).toBe(true);
  expect(mocks.find).toHaveBeenCalledWith({where:expect.objectContaining({machineCode:input.machineId,operationType:'TRANSFER_CNC_TO_PC',target:'TRANSFER_SHARE'})});
  expect(await readFile(path.join(folder,'O1234.P-2'),'utf-8')).toBe('O1234 test');
  expect(mocks.update).toHaveBeenCalledWith({where:{id:row.id},data:expect.objectContaining({status:'SUCCESS',fileSizeAfter:10})});
  expect(mocks.broadcast).toHaveBeenCalledWith(expect.objectContaining({type:'file_downloaded'}));
});
it('does not write a transfer that is already completed', async () => {
  mocks.find.mockResolvedValue({...row,status:'SUCCESS'});
  expect(await completeCncDownload(input,folder)).toBe(true);
  expect(await readdir(folder)).toEqual([]);
  expect(mocks.update).not.toHaveBeenCalled();
});
it('reports file write failure and omits the downloaded event', async () => {
  const occupied = path.join(folder,'not-a-directory');
  await writeFile(occupied,'fixture');
  expect(await completeCncDownload(input,occupied)).toBe(true);
  expect(mocks.update).toHaveBeenCalledWith({where:{id:row.id},data:expect.objectContaining({status:'FAILURE'})});
  expect(mocks.broadcast).not.toHaveBeenCalled();
});
