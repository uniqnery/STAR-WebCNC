import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const repair = require('../../../installer/runtime/repair.cjs');
const roots: string[] = [];
function fixture() {
  const root = path.resolve('output/installer-repair-test-' + randomUUID()); roots.push(root);
  const app = path.join(root, 'Program With Spaces'), data = path.join(root, 'Preserved Data'), bundle = path.join(root, 'bundle');
  const server = path.join(app, 'releases/2.0.0.3/server');
  fs.mkdirSync(path.join(server, 'node_modules'), { recursive: true }); fs.mkdirSync(path.join(data, 'database'), { recursive: true }); fs.mkdirSync(path.join(app, 'runtime'));
  fs.writeFileSync(path.join(app, 'install.json'), JSON.stringify({ version: '2.0.0.3', data, installationId: 'a'.repeat(16) }));
  fs.writeFileSync(path.join(data, 'installation.json'), JSON.stringify({ id: 'a'.repeat(16), product: 'SmartThinkingPro', installDirectory: app, ports: { web: 17300 } }));
  fs.writeFileSync(path.join(data, 'database/preserve.bin'), 'EXISTING CUSTOMER DATABASE');
  fs.writeFileSync(path.join(server, 'package.json'), JSON.stringify({ dependencies: {} })); fs.writeFileSync(path.join(server, 'package-lock.json'), '{"lockfileVersion":3}');
  fs.writeFileSync(path.join(app, 'runtime/launch.vbs'), 'original launcher');
  const content: Record<string, string> = { 'server/package.json': JSON.stringify({ dependencies: { 'web-push': '3.6.7' } }), 'server/package-lock.json': '{"lockfileVersion":3,"patched":true}', 'runtime/launch.vbs': 'fixed launcher', 'runtime/launcher.cjs': 'new helper', 'server/node_modules/web-push/index.js': 'module.exports={};', 'server/node_modules/web-push/package.json': '{"name":"web-push","version":"3.6.7"}' };
  const expected: Record<string, string | null> = {}, files: { target: string; sha256: string }[] = [];
  for (const [name, text] of Object.entries(content)) {
    const source = path.join(bundle, 'payload', name); fs.mkdirSync(path.dirname(source), { recursive: true }); fs.writeFileSync(source, text);
    files.push({ target: name, sha256: repair.digest(source) });
    if (!name.includes('node_modules')) { const old = name.startsWith('server/') ? path.join(server, name.slice(7)) : path.join(app, name); expected[name] = fs.existsSync(old) ? repair.digest(old) : null; }
  }
  fs.writeFileSync(path.join(bundle, 'repair-manifest.json'), JSON.stringify({ version: '2.0.0.3', files, expected }));
  return { root, app, data, server, bundle };
}
afterEach(() => { for (const root of roots.splice(0)) {
  if (!root.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe test cleanup');
  fs.rmSync(root, { recursive: true, force: true });
} });
it('backs up all modified files before stop, preserves the database, and rolls program files back', async () => {
  const f = fixture(), databaseHash = repair.digest(path.join(f.data, 'database/preserve.bin'));
  const result = await repair.apply(f.app, f.bundle, async () => {
    const backups = fs.readdirSync(path.join(f.data, 'backups')); expect(backups).toHaveLength(1);
    expect(fs.existsSync(path.join(f.data, 'backups', backups[0], 'files/runtime/launch.vbs'))).toBe(true);
    expect(fs.readFileSync(path.join(f.app, 'runtime/launch.vbs'), 'utf8')).toBe('original launcher');
  });
  expect(fs.readFileSync(path.join(f.app, 'runtime/launch.vbs'), 'utf8')).toBe('fixed launcher');
  expect(repair.digest(path.join(f.data, 'database/preserve.bin'))).toBe(databaseHash);
  expect(result.databaseChanged).toBe(false); expect(result.dockerVolumesChanged).toBe(false);
  await repair.rollback(f.app, result.backup, async () => {});
  expect(fs.readFileSync(path.join(f.app, 'runtime/launch.vbs'), 'utf8')).toBe('original launcher');
  expect(fs.existsSync(path.join(f.app, 'runtime/launcher.cjs'))).toBe(false);
  expect(fs.existsSync(path.join(f.server, 'node_modules/web-push'))).toBe(false);
  expect(repair.digest(path.join(f.data, 'database/preserve.bin'))).toBe(databaseHash);
});
it('refuses a different baseline without stopping or changing existing customer data', async () => {
  const f = fixture(); let stopped = false;
  fs.writeFileSync(path.join(f.app, 'runtime/launch.vbs'), 'a later customer fix');
  await expect(repair.apply(f.app, f.bundle, async () => { stopped = true; })).rejects.toThrow('BASELINE_MISMATCH');
  expect(stopped).toBe(false); expect(fs.existsSync(path.join(f.data, 'backups'))).toBe(false);
});
it('rejects tampered recovery files before copying', async () => {
  const f = fixture(); fs.writeFileSync(path.join(f.bundle, 'payload/runtime/launch.vbs'), 'tampered');
  await expect(repair.apply(f.app, f.bundle, async () => {})).rejects.toThrow('HASH_MISMATCH');
});
it('preserves a later edit rather than overwriting it during rollback', async () => {
  const f = fixture(), result = await repair.apply(f.app, f.bundle, async () => {});
  fs.writeFileSync(path.join(f.app, 'runtime/launch.vbs'), 'a later customer fix');
  await expect(repair.rollback(f.app, result.backup, async () => {})).rejects.toThrow('ROLLBACK_LATER_CHANGE');
  expect(fs.readFileSync(path.join(f.app, 'runtime/launch.vbs'), 'utf8')).toBe('a later customer fix');
});
