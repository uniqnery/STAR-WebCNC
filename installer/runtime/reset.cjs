const fs = require('node:fs'), path = require('node:path');
const { safeDataDirectory, readJson, writeJson } = require('./deployment.cjs');
function validateOwnership(i, programRoot) {
  const app = fs.realpathSync(programRoot), data = safeDataDirectory(app, i.data);
  if (fs.realpathSync(data).toLowerCase() !== data.toLowerCase()) throw new Error('RESET_REPARSE_POINT_REJECTED');
  const marker = readJson(path.join(data, 'installation.json'));
  const owner = readJson(path.join(app, 'install.json'));
  if (marker.product !== 'SmartThinkingPro' || marker.id !== i.settings.id || owner.installationId !== marker.id || path.resolve(owner.data).toLowerCase() !== data.toLowerCase() || path.resolve(marker.installDirectory || '').toLowerCase() !== app.toLowerCase()) throw new Error('RESET_OWNERSHIP_NOT_VERIFIED');
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const target = path.join(folder, name), stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) throw new Error('RESET_REPARSE_POINT_REJECTED');
      if (name === 'installation.json' && target !== path.join(data, name)) {
        const backupRoot = path.join(data, 'backups') + path.sep;
        const backup = target.startsWith(backupRoot) ? readJson(target) : null;
        if (backup?.product !== 'SmartThinkingPro' || backup.id !== marker.id) throw new Error('RESET_NESTED_INSTALLATION_REJECTED');
      }
      if (stat.isDirectory()) walk(target);
    }
  }
  walk(data);
  return { installationId: marker.id, programDirectory: app, dataDirectory: data, project: `smartthinkingpro-${marker.id}` };
}
function diagnostic(i, plan) {
  const folder = path.join(path.dirname(plan.dataDirectory), 'SmartThinkingPro-Diagnostics', `${plan.installationId}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  if (folder.toLowerCase().startsWith(plan.dataDirectory.toLowerCase() + path.sep)) throw new Error('DIAGNOSTIC_PATH_INVALID');
  fs.mkdirSync(folder, { recursive: true });
  let status; try { status = readJson(path.join(i.data, 'status.json')); } catch { status = { stage: 'unavailable' }; }
  writeJson(path.join(folder, 'diagnostic.json'), { version: i.version, at: new Date().toISOString(), installationId: plan.installationId, status, dataDeletionRequested: true });
  const secrets = Object.values(i.settings).filter(value => typeof value === 'string' && value.length >= 16);
  for (const file of ['launcher.log', 'server.log']) {
    const source = path.join(i.data, 'logs', file); if (!fs.existsSync(source)) continue;
    // Keep a bounded tail. Never export settings, databases, templates or registration codes.
    const fd = fs.openSync(source, 'r'), size = fs.fstatSync(fd).size, buffer = Buffer.alloc(Math.min(size, 256 * 1024));
    fs.readSync(fd, buffer, 0, buffer.length, Math.max(0, size - buffer.length)); fs.closeSync(fd);
    let text = buffer.toString('utf8').replace(/([a-z]+:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@').replace(/\beyJ[A-Za-z0-9_.-]+/g, '[redacted-token]');
    for (const value of secrets) text = text.split(value).join('[redacted]');
    fs.writeFileSync(path.join(folder, file), text);
  }
  return folder;
}
async function reset(i, programRoot, confirmation, stop, removeResources) {
  const plan = validateOwnership(i, programRoot);
  if (confirmation !== plan.installationId) throw new Error('RESET_EXPLICIT_CONFIRMATION_REQUIRED');
  const archive = diagnostic(i, plan);
  await stop(); await removeResources();
  // Recheck the resolved absolute target and ownership immediately before recursive deletion.
  const checked = validateOwnership(i, programRoot);
  if (checked.dataDirectory !== plan.dataDirectory) throw new Error('RESET_TARGET_CHANGED');
  fs.rmSync(checked.dataDirectory, { recursive: true, maxRetries: 5, retryDelay: 1000 });
  if (fs.existsSync(checked.dataDirectory)) throw new Error('RESET_DATA_REMAINS');
  for (const file of ['install.json', 'install-info.ini', 'reset-preview.ini', 'Smart Thinking Pro.url']) {
    const target = path.join(plan.programDirectory, file); if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  return { dataRemoved: true, diagnostics: archive, programRemoval: 'Windows uninstaller' };
}
module.exports = { validateOwnership, diagnostic, reset };
