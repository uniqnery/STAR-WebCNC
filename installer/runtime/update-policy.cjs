// Used by Setup before overwriting any installed files. No database mutation here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function updatePlan(app, metadata) {
  const installed = JSON.parse(fs.readFileSync(path.join(app, 'install.json'), 'utf8'));
  const data = path.resolve(installed.data), settings = JSON.parse(fs.readFileSync(path.join(data, 'installation.json'), 'utf8'));
  if (settings.product !== 'SmartThinkingPro' || settings.id !== installed.installationId || path.resolve(settings.installDirectory).toLowerCase() !== path.resolve(app).toLowerCase()) throw Error('UPDATE_OWNERSHIP_MISMATCH');
  const stateFile = path.join(data, 'schema.json');
  if (!fs.existsSync(stateFile)) return { installed, schema: metadata.schemaHash, migration: false };
  const schema = JSON.parse(fs.readFileSync(stateFile, 'utf8')).hash;
  if (schema === metadata.schemaHash) return { installed, schema, migration: false };
  const migration = metadata.schemaUpdates?.find(item => item.fromVersion === installed.version && item.fromSchemaHash === schema);
  if (!migration) throw Error('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
  const oldBaseline = path.join(app, 'releases', installed.version, 'schema.sql');
  if (digest(oldBaseline) !== schema) throw Error('UPDATE_BASELINE_MISMATCH');
  return { installed, schema, migration: true };
}
if (require.main === module) {
  try {
    const app = path.resolve(process.argv[2]), metadata = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(metadata.version) || !/^[a-f0-9]{64}$/.test(metadata.schemaHash)) throw Error('UPDATE_METADATA_INVALID');
    const plan = updatePlan(app, metadata);
    // The old manager still enforces version ordering and takes a complete DB/files backup.
    execFileSync(path.join(app, 'runtime/node.exe'), [path.join(app, 'runtime/manage.cjs'), 'prepare', metadata.version, plan.schema], { cwd: app, windowsHide: true, stdio: 'pipe', timeout: 240000 });
    console.log('Update preflight and pre-update backup completed.');
  } catch { console.error('Update preflight/backup failed. Existing data and program files were not replaced.'); process.exitCode = 1; }
}
module.exports = { updatePlan };
