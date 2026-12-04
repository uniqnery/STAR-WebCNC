const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { assess, finishLegacyBackup } = require('../installer/runtime/update-policy.cjs');

test('only untouched preparing journal can move to a newer installer', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-prepare-retry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'app'), data = path.join(root, 'data');
  const schema = 'releases/2.0.0.6/schema.sql';
  fs.mkdirSync(path.join(app, 'releases/2.0.0.6'), { recursive: true });
  fs.mkdirSync(data);
  const installed = { version: '2.0.0.6', data, installationId: 'f'.repeat(16) };
  const sha256 = createHash('sha256').update('schema').digest('hex');
  const metadata = { version: '2.0.0.10', schemaHash: sha256, supportedUpgradeVersions: [installed.version] };
  const json = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
  fs.writeFileSync(path.join(app, schema), 'schema');
  json(path.join(app, 'install.json'), installed);
  json(path.join(app, 'product.json'), { programFiles: [{ path: schema, sha256 }] });
  json(path.join(data, 'installation.json'), { product: 'SmartThinkingPro', id: installed.installationId, installDirectory: app });
  json(path.join(data, 'schema.json'), { hash: sha256 });
  const journal = path.join(data, 'install-operation.json');
  const previous = { installationId: installed.installationId, fromVersion: installed.version, targetVersion: '2.0.0.9' };
  json(journal, { ...previous, stage: 'files-installed' });
  assert.throws(() => assess(app, metadata, data), /UPDATE_PREVIOUS_OPERATION_INCOMPLETE/);
  json(journal, { ...previous, stage: 'preparing' });
  assert.equal(assess(app, metadata, data).action, 'retry');
  fs.mkdirSync(path.join(app, 'releases/2.0.0.9'));
  assert.throws(() => assess(app, metadata, data), /UPDATE_PREVIOUS_OPERATION_INCOMPLETE/);
});

test('legacy pipe error requires a new owned backup and an independently valid archive', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-legacy-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const name = '2026-12-04T12-33-19-879Z', folder = path.join(root, name);
  const installed = { installationId: 'a'.repeat(16), version: '2.0.0.6' };
  const started = new Date(Date.now() - 10000).toISOString();
  const failure = { status: 1, stderr: 'Smart Thinking Pro: write EOF. Check installation logs.' };
  fs.mkdirSync(path.join(folder, 'templates'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'files'));
  fs.writeFileSync(path.join(folder, 'installation.json'), JSON.stringify({ id: installed.installationId }));
  fs.writeFileSync(path.join(folder, 'schema.json'), '{}');
  fs.writeFileSync(path.join(folder, 'database.dump'), 'synthetic');
  assert.throws(() => finishLegacyBackup(failure, root, new Set([name]), installed, started), /UPDATE_LEGACY_BACKUP_NOT_UNIQUE/);
  assert.throws(() => finishLegacyBackup(failure, root, new Set(), installed, started, () => {
    throw Error('DATABASE_BACKUP_INVALID');
  }), /DATABASE_BACKUP_INVALID/);
  assert.equal(fs.existsSync(path.join(folder, 'complete.json')), false);
  finishLegacyBackup(failure, root, new Set(), installed, started, (id, dump) => {
    assert.equal(id, installed.installationId);
    assert.equal(dump, path.join(folder, 'database.dump'));
  });
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'complete.json'))).version, installed.version);
});
