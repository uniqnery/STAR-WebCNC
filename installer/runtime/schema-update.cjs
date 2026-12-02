// Only the exact supported baseline can be migrated. Customer data is never reseeded.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function migrateSchema(i, product, env, backup, runSql, writeJson) {
  const stateFile = path.join(i.data, 'schema.json'), before = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const migration = product.schemaUpdates?.find(item => item.fromSchemaHash === before.hash);
  if (!migration) throw Error('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
  const folder = path.join(i.release, 'migrations', migration.fromVersion), sql = path.join(folder, 'migration.sql'), old = path.join(folder, 'schema.prisma');
  if (hash(sql) !== migration.sqlHash || hash(old) !== migration.modelHash) throw Error('MIGRATION_FILE_MISMATCH');
  const prisma = path.join(i.release, 'server/node_modules/prisma/build/index.js');
  async function matches(model) {
    try { await exec(process.execPath, [prisma, 'migrate', 'diff', '--from-schema-datasource', model, '--to-schema-datamodel', model, '--exit-code'], { env, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 }); return true; }
    catch (error) { if (error.code === 2) return false; throw Error('MIGRATION_SCHEMA_CHECK_FAILED'); }
  }
  const target = path.join(i.release, 'server/prisma/schema.prisma');
  // A crash after SQL commit but before the marker write can safely finish the marker.
  if (!await matches(target)) {
    if (!await matches(old)) throw Error('MIGRATION_DATABASE_BASELINE_MISMATCH');
    await backup(i);
    await runSql(fs.readFileSync(sql, 'utf8'));
    if (!await matches(target)) throw Error('MIGRATION_RESULT_MISMATCH_RESTORE_BACKUP_REQUIRED');
  }
  writeJson(stateFile, { ...before, hash: product.schemaHash, migratedFromHash: before.hash, migratedVersion: product.version });
}
module.exports = { migrateSchema };
