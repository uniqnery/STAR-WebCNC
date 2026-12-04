const path = require('node:path'), fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { readJson } = require('./deployment.cjs');
const { openDefaultBrowser } = require('./shell-open.cjs');
async function openInstallation(i, app, options = {}) {
  const now = options.now || Date.now, wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const request = options.fetch || fetch, launchedAt = now(), deadline = launchedAt + (options.timeoutMs || 180000);
  const base = new URL(`http://127.0.0.1:${i.settings.ports.web}/`);
  let readyUrl;
  const start = options.start || (() => {
    const fd = fs.openSync(path.join(i.data, 'logs', 'bootstrap.log'), 'a');
    const child = spawn(process.execPath, [path.join(app, 'runtime', 'manage.cjs'), 'run'], { cwd: app, detached: true, windowsHide: true, stdio: ['ignore', fd, fd] });
    fs.closeSync(fd); child.unref(); return new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  });
  try {
    await start();
    while (now() < deadline) {
      let status;
      try { status = readJson(path.join(i.data, 'status.json')); } catch {}
      if (status?.stage === 'failed' && (!status.checkedAt || Date.parse(status.checkedAt) >= launchedAt)) throw new Error(`${status.errorCode || 'STARTUP_FAILED'}: ${status.message || ''}`);
      let health, ok = false;
      try {
        const response = await request(new URL('/health', base), { signal: AbortSignal.timeout(3000) });
        health = await response.json(); ok = response.ok;
      } catch {}
      if (ok && health?.status === 'ok' && health.installationId === i.settings.id && health.services?.redis && health.services?.mqtt && ['ready', 'degraded'].includes(status?.stage)) {
        const url = new URL('/settings', base).href;
        readyUrl = url;
        if (options.browse) await options.browse(url);
        else await openDefaultBrowser(url, options.browserOptions);
        return url;
      }
      await wait(1000);
    }
    throw new Error('STARTUP_WAIT_TIMEOUT');
  } catch (error) {
    const { redact } = require('./startup-state.cjs');
    const reason = readyUrl ? `The server is ready, but Windows could not open the default browser.\nOpen this address manually: ${readyUrl}\nBROWSER_OPEN_FAILED` : redact(error.message, i.settings);
    const message = `${reason}\n\nLogs: ${path.join(i.data, 'logs')}\nCheck launcher.log, server.log and bootstrap.log.\nNo database or Docker volume was deleted.`;
    if (options.notify) await options.notify(message);
    else await new Promise(resolve => execFile('wscript.exe', [path.join(app, 'runtime', 'startup-error.vbs'), message, path.join(i.data, 'logs'), readyUrl ? 'Smart Thinking Pro browser' : 'Smart Thinking Pro startup'], { windowsHide: true }, () => resolve()));
    throw error;
  }
}
module.exports = { openInstallation };
