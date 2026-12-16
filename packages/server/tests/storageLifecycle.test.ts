import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expect, test } from 'vitest';
import { checkDiskSpace } from '../../../installer/runtime/update-policy.cjs';
import { appendLog } from '../../../installer/runtime/bounded-log.cjs';

const GiB = 1024 ** 3;

test('charges payload and backup against shared drives and checks Docker separately', () => {
  const probe = (location: string) => ({ root: location.startsWith('D:') ? 'D:' : 'C:',
    available: location.startsWith('D:') ? GiB : 4 * GiB });
  const options = { existing: true, probe, measure: () => GiB / 4, dockerPaths: ['D:/Docker'] };
  for (let i = 0; i < 4; i++) {
    const drives = checkDiskSpace('C:/App', 'C:/Data', { programFiles: [{ bytes: GiB }] }, options);
    expect(drives).toEqual([
      { root: 'C:', available: 4 * GiB, required: 4.75 * GiB },
      { root: 'D:', available: GiB, required: 2 * GiB },
    ]);
    expect(drives.every((drive: { required: number; available: number }) => drive.required > drive.available)).toBe(true);
  }
});

test('rotates continuously and bounds legacy oversized files', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-log-retention-'));
  const file = path.join(folder, 'server.log');
  try {
    fs.writeFileSync(file, 'x'.repeat(140));
    for (let i = 0; i < 100; i++) {
      appendLog(file, `message ${i}\n`, { limit: 32 });
      expect(fs.readdirSync(folder).length).toBeLessThanOrEqual(4);
      for (const name of fs.readdirSync(folder)) expect(fs.statSync(path.join(folder, name)).size).toBeLessThanOrEqual(32);
    }
    expect(fs.readFileSync(file, 'utf8')).toContain('message 99');
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('retains only recent verified automatic updates after the current update is healthy', () => {
  const { keepRecentUpdateBackups } = require('../../../installer/runtime/backup-retention.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-backup-retention-'));
  const make = (day: number, installationId?: string, complete = true) => {
    const folder = path.join(root, `2026-12-${String(day).padStart(2, '0')}T00-00-00-000Z`);
    fs.mkdirSync(folder);
    if (installationId) fs.writeFileSync(path.join(folder, 'auto-update.json'), JSON.stringify({
      installationId, at: new Date(Date.UTC(2026, 11, day)).toISOString(),
    }));
    if (complete) for (const file of ['complete.json', 'program-files.json', 'database.dump'])
      fs.writeFileSync(path.join(folder, file), 'fixture');
    return folder;
  };
  try {
    const manual = make(1), foreign = make(2, 'other'), incomplete = make(3, 'owned', false);
    const automatic = Array.from({ length: 7 }, (_, index) => make(index + 4, 'owned'));
    expect(keepRecentUpdateBackups(root, 'owned', incomplete)).toBe(0);
    const current = automatic[automatic.length - 1];
    expect(keepRecentUpdateBackups(root, 'owned', current)).toBe(4);
    expect(keepRecentUpdateBackups(root, 'owned', current)).toBe(0);
    for (const folder of [manual, foreign, incomplete, ...automatic.slice(-3)]) expect(fs.existsSync(folder)).toBe(true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
