// Explicit Test 3 program repair. Never runs database/container removal or schema commands.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { inside, assertInstalled } = require('./dependencies.cjs');
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
function installation(app) {
  app = fs.realpathSync(app);
  const owner = json(path.join(app, 'install.json'));
  if (owner.version !== '2.0.0.3') throw Error('REPAIR_REQUIRES_TEST3');
  const data = fs.realpathSync(owner.data), settings = json(path.join(data, 'installation.json'));
  if (settings.product !== 'SmartThinkingPro' || owner.installationId !== settings.id || fs.realpathSync(settings.installDirectory).toLowerCase() !== app.toLowerCase()) throw Error('REPAIR_INSTALLATION_IDENTITY_MISMATCH');
  const server = path.join(app, 'releases', owner.version, 'server');
  return { app, data, server, settings, version: owner.version };
}
function target(i, name) {
  if (!/^(?:runtime\/[a-z-]+\.(?:cjs|vbs)|server\/package(?:-lock)?\.json|server\/node_modules\/web-push\/.+)$/.test(name) || name.split('/').some(piece => piece === '..' || !piece)) throw Error('REPAIR_TARGET_INVALID');
  const destination = name.startsWith('server/') ? path.join(i.server, name.slice(7)) : path.join(i.app, name);
  let parent = path.dirname(destination);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  if (!inside(i.app, parent)) throw Error('REPAIR_TARGET_OUTSIDE_INSTALLATION');
  if (fs.existsSync(destination) && (!inside(i.app, destination) || fs.lstatSync(destination).isSymbolicLink())) throw Error('REPAIR_REPARSE_POINT_REJECTED');
  return destination;
}
function readBundle(bundle) {
  const manifest = json(path.join(bundle, 'repair-manifest.json'));
  if (manifest.version !== '2.0.0.3' || !Array.isArray(manifest.files) || !manifest.files.length) throw Error('REPAIR_BUNDLE_INVALID');
  for (const entry of manifest.files) {
    const source = path.join(bundle, 'payload', entry.target);
    if (!inside(path.join(bundle, 'payload'), source) || digest(source) !== entry.sha256) throw Error('REPAIR_BUNDLE_HASH_MISMATCH');
  }
  return manifest;
}
async function apply(app, bundle, stop) {
  const i = installation(app), manifest = readBundle(bundle);
  for (const [name, expected] of Object.entries(manifest.expected)) {
    const file = target(i, name);
    if ((fs.existsSync(file) ? digest(file) : null) !== expected) throw Error(`REPAIR_BASELINE_MISMATCH: ${name}`);
  }
  if (fs.existsSync(path.join(i.server, 'node_modules', 'web-push'))) throw Error('WEB_PUSH_ALREADY_PRESENT_REVIEW_REQUIRED');
  const backup = path.join(i.data, 'backups', 'startup-repair-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex'));
  const plan = { installationId: i.settings.id, app: i.app, version: i.version, files: [] };
  // Validate every destination before stopping or copying anything.
  for (const entry of manifest.files) {
    const file = target(i, entry.target);
    plan.files.push({ target: entry.target, before: fs.existsSync(file) ? digest(file) : null, after: entry.sha256 });
  }
  for (const entry of plan.files) {
    if (entry.before === null) continue;
    const saved = path.join(backup, 'files', entry.target); fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(target(i, entry.target), saved);
    if (digest(saved) !== entry.before) throw Error('REPAIR_BACKUP_FAILED');
  }
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(backup, 'repair-backup.json'), JSON.stringify(plan, null, 2));
  await stop(i);
  try {
    for (const entry of plan.files) {
      const file = target(i, entry.target); fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(path.join(bundle, 'payload', entry.target), file);
      if (digest(file) !== entry.after) throw Error('REPAIR_COPY_FAILED');
    }
    assertInstalled(i.server);
  } catch (error) { error.message += `; backup: ${backup}`; throw error; }
  return { backup, installationId: i.settings.id, databaseChanged: false, dockerVolumesChanged: false };
}
async function rollback(app, backup, stop) {
  const i = installation(app), plan = json(path.join(backup, 'repair-backup.json'));
  if (!inside(path.join(i.data, 'backups'), backup) || plan.installationId !== i.settings.id || plan.app.toLowerCase() !== i.app.toLowerCase()) throw Error('REPAIR_BACKUP_IDENTITY_MISMATCH');
  for (const entry of plan.files) {
    const file = target(i, entry.target);
    if (fs.existsSync(file) && digest(file) !== entry.after && digest(file) !== entry.before) throw Error(`REPAIR_ROLLBACK_LATER_CHANGE: ${entry.target}`);
    if (entry.before !== null && digest(path.join(backup, 'files', entry.target)) !== entry.before) throw Error('REPAIR_BACKUP_HASH_MISMATCH');
  }
  await stop(i);
  for (const entry of plan.files) {
    const file = target(i, entry.target);
    if (entry.before !== null) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(path.join(backup, 'files', entry.target), file); }
    else if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  // Remove only empty directories created for the added web-push package.
  const moduleRoot = path.join(i.server, 'node_modules', 'web-push');
  function empty(folder) { if (!inside(moduleRoot, folder) || fs.lstatSync(folder).isSymbolicLink()) throw Error('REPAIR_REPARSE_POINT_REJECTED');
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) if (item.isDirectory()) empty(path.join(folder, item.name));
    if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
  }
  if (fs.existsSync(moduleRoot)) empty(moduleRoot);
  return { restored: true, databaseChanged: false, dockerVolumesChanged: false };
}
module.exports = { installation, apply, rollback, digest };
