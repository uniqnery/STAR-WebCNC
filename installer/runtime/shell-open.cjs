const path = require('node:path');
const { execFile } = require('node:child_process');

function openDefaultBrowser(value, options = {}) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) throw Error('BROWSER_URL_INVALID');
  // Ask Windows to open the registered browser. Do not wait for Explorer/browser exit codes.
  // The target is passed as data, never interpolated into PowerShell source.
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => (options.execFile || execFile)(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:STP_BROWSER_TARGET -ErrorAction Stop | Out-Null"],
    { windowsHide: true, timeout: 15000, env: { ...process.env, STP_BROWSER_TARGET: url.href } },
    error => error ? reject(Error('BROWSER_OPEN_FAILED', { cause: error })) : resolve()));
}
module.exports = { openDefaultBrowser };
