const fs = require('node:fs'), path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const repair = require('../installer/runtime/repair.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const app = path.resolve(process.argv[2] || ''), bundle = path.resolve(process.argv[3] || '');
  const i = repair.installation(app), node = path.join(app, 'runtime', 'node.exe');
  const stop = () => execFileSync(node, [path.join(app, 'runtime', 'manage.cjs'), 'stop'], { cwd: app, windowsHide: true, timeout: 150000, stdio: 'pipe' });
  if (process.argv[4] === '--rollback') {
    console.log(JSON.stringify(await repair.rollback(app, path.resolve(process.argv[5]), stop)));
    console.log('Original files restored. The original missing-dependency failure may return.'); return;
  }
  const result = await repair.apply(app, bundle, stop);
  console.log('Program files repaired. Backup: ' + result.backup);
  const fd = fs.openSync(path.join(i.data, 'logs', 'repair-bootstrap.log'), 'a');
  const manager = spawn(node, [path.join(app, 'runtime', 'manage.cjs'), 'run'], { cwd: app, windowsHide: true, detached: true, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd); manager.on('error', () => {}); manager.unref();
  const base = `http://127.0.0.1:${i.settings.ports.web}`;
  let verified = false;
  for (let attempt = 0; attempt < 180; attempt++) {
    let status; try { status = JSON.parse(fs.readFileSync(path.join(i.data, 'status.json'), 'utf8')); } catch {}
    if (status?.stage === 'failed') throw Error(`${status.errorCode}: ${status.message}; backup: ${result.backup}`);
    try {
      const response = await fetch(base + '/health', { signal: AbortSignal.timeout(2000) }), health = await response.json();
      if (response.ok && health.installationId === i.settings.id && health.services?.redis && health.services?.mqtt && ['ready', 'degraded'].includes(status?.stage)) { verified = true; break; }
    } catch {}
    await sleep(1000);
  }
  if (!verified) throw Error('REPAIR_STARTUP_TIMEOUT; inspect logs; backup: ' + result.backup);
  const pages = {};
  for (const route of ['/', '/settings', '/login']) pages[route] = (await fetch(base + route, { signal: AbortSignal.timeout(5000) })).status;
  const report = { ...result, at: new Date().toISOString(), url: base, health: true, databaseVerifiedByManager: true, redis: true, mqtt: true, pages, loginWithUserCredentials: 'not tested', physicalCnc: 'not tested', notificationDelivery: 'not tested', windowsReboot: 'not tested' };
  fs.writeFileSync(path.join(result.backup, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
