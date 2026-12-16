import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const { assess, verifyDatabase } = require('../../../installer/runtime/update-policy.cjs');
const policy = path.resolve('installer/runtime/update-policy.cjs');
const roots: string[] = [];
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
function fixture() {
  const root = path.resolve('output/unified-installer-test-' + randomUUID()); roots.push(root);
  const app = path.join(root, 'app'), data = path.join(root, 'data');
  function write(file: string, value: unknown) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); }
  const baseline = 'verified SQL baseline', schemaHash = sha(baseline);
  const metadata = { version: '2.0.0.6', schemaHash, supportedUpgradeVersions: ['2.0.0.4', '2.0.0.5'], programFiles: [{ path: 'install.json', sha256: sha('fixture'), bytes: 4096 }], schemaUpdates: [] as any[] };
  const installed = { version: '2.0.0.5', data, installationId: 'owned' };
  const settings = { product: 'SmartThinkingPro', id: 'owned', installDirectory: app, databasePassword: 'private-db-secret', ports: { database: 17301 } };
  write(path.join(app, 'install.json'), installed); write(path.join(data, 'installation.json'), settings);
  write(path.join(data, 'schema.json'), { hash: schemaHash });
  write(path.join(app, 'releases/2.0.0.5/schema.sql'), baseline);
  write(path.join(app, 'releases/2.0.0.5/server/prisma/schema.prisma'), 'test model');
  write(path.join(root, 'product.json'), metadata);
  return { root, app, data, metadata, installed, settings, write, schemaHash };
}
afterEach(() => { for (const root of roots.splice(0)) {
  if (!root.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe cleanup');
  fs.rmSync(root, { recursive: true, force: true });
} });
it('distinguishes new installation, supported update and same-version repair without mutation', () => {
  const f = fixture();
  expect(assess(path.join(f.root, 'empty'), f.metadata).action).toBe('install');
  const before = fs.readFileSync(path.join(f.app, 'install.json'), 'utf8');
  expect(assess(f.app, f.metadata).action).toBe('update');
  expect(assess(f.app, { ...f.metadata, version: '2.0.0.5' }).action).toBe('repair');
  expect(fs.readFileSync(path.join(f.app, 'install.json'), 'utf8')).toBe(before);
  expect(fs.existsSync(path.join(f.data, 'backups'))).toBe(false);
});
it('rejects downgrades and unlisted source versions even if the schema is unchanged', () => {
  const f = fixture();
  expect(() => assess(f.app, { ...f.metadata, version: '2.0.0.4' })).toThrow('DOWNGRADE');
  expect(() => assess(f.app, { ...f.metadata, supportedUpgradeVersions: [] })).toThrow('VERSION_NOT_SUPPORTED');
});
it('blocks a repair request with a different version and a mismatched data folder', () => {
  const f = fixture();
  expect(() => assess(f.app, f.metadata, f.data, 'repair')).toThrow('REPAIR_REQUIRES_SAME_VERSION');
  expect(() => assess(f.app, f.metadata, path.join(f.root, 'wrong data'))).toThrow('DATA_DIRECTORY_MISMATCH');
});
it('blocks missing markers and a modified baseline before replacing any files', () => {
  const f = fixture();
  fs.unlinkSync(path.join(f.data, 'schema.json'));
  expect(() => assess(f.app, f.metadata)).toThrow('SCHEMA_STATE_MISSING');
  f.write(path.join(f.data, 'schema.json'), { hash: f.schemaHash });
  f.write(path.join(f.app, 'releases/2.0.0.5/schema.sql'), 'unexpected SQL');
  expect(() => assess(f.app, f.metadata)).toThrow('BASELINE_MISMATCH');
});
it('counts missing and modified program files for repair and rejects out-of-root inventory paths', () => {
  const f = fixture();
  const metadata = { ...f.metadata, version: '2.0.0.5', programFiles: [
    { path: 'releases/2.0.0.5/schema.sql', sha256: f.schemaHash },
    { path: 'runtime/missing.cjs', sha256: sha('expected') },
    { path: 'releases/2.0.0.5/server/prisma/schema.prisma', sha256: sha('different model') },
  ] };
  expect(assess(f.app, metadata).integrity).toMatchObject({ available: true, checked: 3, changed: ['runtime/missing.cjs', 'releases/2.0.0.5/server/prisma/schema.prisma'] });
  metadata.programFiles = [{ path: '../data/installation.json', sha256: sha('anything') }];
  expect(() => assess(f.app, metadata)).toThrow('FILE_MANIFEST_INVALID');
});
it('requires an explicit verified conversion for a changed schema', () => {
  const f = fixture(); f.metadata.schemaHash = sha('new schema');
  expect(() => assess(f.app, f.metadata)).toThrow('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
  f.metadata.schemaUpdates = [{ fromVersion: '2.0.0.5', fromSchemaHash: f.schemaHash }];
  expect(assess(f.app, f.metadata).migration).toBe(true);
});
it('detects an interrupted operation and blocks a different target or installation identity', () => {
  const f = fixture(), file = path.join(f.data, 'install-operation.json');
  f.write(file, { installationId: 'owned', targetVersion: '2.0.0.6', stage: 'prepared' });
  expect(assess(f.app, f.metadata).action).toBe('retry');
  expect(() => assess(f.app, { ...f.metadata, version: '2.0.0.7' })).toThrow('PREVIOUS_OPERATION_INCOMPLETE');
  f.write(file, { installationId: 'other', targetVersion: '2.0.0.6', stage: 'prepared' });
  expect(() => assess(f.app, f.metadata)).toThrow('JOURNAL_IDENTITY_MISMATCH');
});
it('recognizes preserved-data reinstall only for the same owned schema', () => {
  const f = fixture(); fs.unlinkSync(path.join(f.app, 'install.json'));
  expect(assess(f.app, f.metadata, f.data).action).toBe('reinstall');
  expect(() => assess(f.app, { ...f.metadata, schemaHash: sha('new') }, f.data)).toThrow('PRESERVED_DATABASE');
});
it('produces a readable inspection report without running the installed manager or exposing secrets', () => {
  const f = fixture(), report = path.join(f.root, 'report.txt');
  const result = spawnSync(process.execPath, [policy, '--inspect', f.app, path.join(f.root, 'product.json'), report], { windowsHide: true });
  expect(result.status).toBe(0);
  expect(fs.readFileSync(report, 'utf8')).toContain('기존 데이터 보존 업데이트');
  expect(fs.readFileSync(report, 'utf8')).not.toContain(f.settings.databasePassword);
  expect(fs.existsSync(path.join(f.data, 'install-operation.json'))).toBe(false);
});
it('reports a missing schema marker clearly without changing existing data', () => {
  const f = fixture(), report = path.join(f.root, 'report.txt'); fs.unlinkSync(path.join(f.data, 'schema.json'));
  const result = spawnSync(process.execPath, [policy, '--inspect', f.app, path.join(f.root, 'product.json'), report], { windowsHide: true });
  expect(result.status).toBe(1); expect(fs.readFileSync(report, 'utf8')).toContain('UPDATE_SCHEMA_STATE_MISSING');
  expect(fs.existsSync(path.join(f.data, 'backups'))).toBe(false);
});
it('checks actual DB drift with read-only Prisma diff and does not expose connection secrets on failure', () => {
  const f = fixture();
  f.write(path.join(f.app, 'releases/2.0.0.5/server/node_modules/prisma/build/index.js'), 'process.exit(2)');
  expect(() => verifyDatabase(f.app, { installed: f.installed })).toThrow('UPDATE_DATABASE_SCHEMA_MISMATCH');
});
it('saves a verified program snapshot alongside the completed data backup before allowing replacement', () => {
  const f = fixture();
  f.write(path.join(f.app, 'releases/2.0.0.5/server/node_modules/prisma/build/index.js'), 'process.exit(0)');
  fs.mkdirSync(path.join(f.app, 'runtime'), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(f.app, 'runtime/node.exe'));
  f.write(path.join(f.app, 'runtime/manage.cjs'), `const fs=require('fs'),path=require('path');
    if(process.argv[2]!=='prepare')process.exit(1);
    const folder=path.join(${JSON.stringify(f.data)},'backups',new Date().toISOString().replace(/[:.]/g,'-'));
    fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'database.dump'),'mock completed DB backup');
    fs.writeFileSync(path.join(folder,'complete.json'),JSON.stringify({version:'2.0.0.5',at:new Date().toISOString()}));`);
  const installedBefore = fs.readFileSync(path.join(f.app, 'install.json'), 'utf8');
  const result = spawnSync(process.execPath, [policy, f.app, path.join(f.root, 'product.json'), path.join(f.root, 'report.txt')], { windowsHide: true, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const operation = JSON.parse(fs.readFileSync(path.join(f.data, 'install-operation.json'), 'utf8'));
  expect(operation.stage).toBe('prepared');
  expect(fs.existsSync(path.join(operation.backup, 'database.dump'))).toBe(true);
  expect(fs.readFileSync(path.join(operation.programBackup, 'install.json'), 'utf8')).toBe(installedBefore);
  const files = JSON.parse(fs.readFileSync(path.join(operation.backup, 'program-files.json'), 'utf8'));
  for (const entry of files) expect(createHash('sha256').update(fs.readFileSync(path.join(operation.programBackup, entry.path))).digest('hex')).toBe(entry.sha256);
  expect(fs.readFileSync(path.join(f.app, 'install.json'), 'utf8')).toBe(installedBefore);
  expect(operation.stage).not.toBe('healthy');
});

it('repeatedly blocks a low-space update before writing a journal or starting a backup', () => {
  const f = fixture();
  const report = path.join(f.root, 'disk-report.txt');
  const file = path.join(f.root, 'product.json');
  f.write(file, { ...f.metadata, programFiles: [{ bytes: 1024 ** 4 }] });
  const before = fs.readFileSync(path.join(f.app, 'install.json'), 'utf8');
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = spawnSync(process.execPath, [policy, f.app, file, report], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('UPDATE_DISK_SPACE_LOW');
    expect(fs.readFileSync(report, 'utf8')).toContain('저장 공간이 부족');
    expect(fs.existsSync(path.join(f.data, 'install-operation.json'))).toBe(false);
    expect(fs.existsSync(path.join(f.data, 'backups'))).toBe(false);
    expect(fs.readFileSync(path.join(f.app, 'install.json'), 'utf8')).toBe(before);
  }
});
