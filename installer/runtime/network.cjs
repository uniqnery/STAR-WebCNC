// Changes only the exact Funnel handler owned by this installation.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs'), path = require('node:path');
const net = require('node:net');
const exec = promisify(execFile);
const { writeJson, readJson } = require('./deployment.cjs');
async function withLock(i, operation) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const lock = net.createServer();
    try { await new Promise((resolve, reject) => { lock.once('error', reject); lock.listen(`\\\\.\\pipe\\SmartThinkingPro-network-${i.settings.id}`, resolve); }); }
    catch (error) { if (error.code !== 'EADDRINUSE') throw error; await new Promise(resolve => setTimeout(resolve, 100)); continue; }
    try { return await operation(); } finally { await new Promise(resolve => lock.close(resolve)); }
  }
  throw new Error('INSTALLATION_NETWORK_BUSY');
}
async function command(args) {
  const candidates = [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale.exe'];
  const executable = candidates.find(file => fs.existsSync(file)) || candidates[1];
  try { return (await exec(executable, args, { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 })).stdout; }
  catch { throw new Error('TAILSCALE_LOGIN_OR_PERMISSION_REQUIRED'); }
}
function routeState(config, dns, port, target) {
  const handler = config.Web?.[`${dns}:${port}`]?.Handlers;
  if (!config.TCP?.[String(port)] && !handler) return 'empty';
  return config.TCP?.[String(port)]?.HTTPS === true && handler && Object.keys(handler).length === 1 && handler['/']?.Proxy === target ? 'owned' : 'foreign';
}
function relayState(config, target) {
  const entry = config.TCP?.['10000'];
  if (!entry) return 'empty';
  return entry.TerminateTLS && entry.TCPForward === target ? 'owned' : 'foreign';
}
async function inspect(run = command) {
  const status = JSON.parse(await run(['status', '--json']));
  if (status.BackendState !== 'Running' || !status.Self?.DNSName) throw new Error('TAILSCALE_LOGIN_REQUIRED');
  const dns = status.Self.DNSName.replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.ts\.net$/i.test(dns)) throw new Error('TAILSCALE_DNS_UNAVAILABLE');
  const config = JSON.parse(await run(['funnel', 'status', '--json']));
  return { dns, config };
}
async function enable(i, port = 443, run = command) {
  if (![443, 8443].includes(port)) throw new Error('INVALID_HTTPS_PORT');
  const { dns, config } = await inspect(run), target = `http://127.0.0.1:${i.settings.ports.web}`;
  if (routeState(config, dns, port, target) === 'foreign') throw new Error('EXTERNAL_PORT_BELONGS_TO_ANOTHER_SERVICE');
  // Persist ownership intent before exposing anything, so interrupted setup can still be cleaned.
  if (i.data) writeJson(path.join(i.data, 'network-claim.json'), { enabled: true, dns, port, target });
  await run(['funnel', '--bg', '--yes', `--https=${port}`, target]);
  const after = await inspect(run);
  if (routeState(after.config, dns, port, target) !== 'owned' || after.config.AllowFunnel?.[`${dns}:${port}`] !== true) throw new Error('EXTERNAL_ROUTE_NOT_VERIFIED');
  return { enabled: true, dns, port, url: `https://${dns}${port === 443 ? '' : ':' + port}`, target };
}
async function disable(i, run = command) {
  let external = i.settings.external;
  const claimFile = i.data ? path.join(i.data, 'network-claim.json') : null;
  if (!external?.enabled && claimFile && fs.existsSync(claimFile)) external = readJson(claimFile);
  if (!external?.enabled) return;
  const { dns, config } = await inspect(run);
  if (dns !== external.dns) throw new Error('EXTERNAL_IDENTITY_CHANGED');
  const state = routeState(config, dns, external.port, `http://127.0.0.1:${i.settings.ports.web}`);
  if (state === 'foreign') throw new Error('EXTERNAL_ROUTE_CHANGED_REVIEW_REQUIRED');
  if (state === 'owned') await run(['funnel', `--https=${external.port}`, 'off']);
  if (external.relayTarget) {
    const relay = relayState(config, external.relayTarget);
    if (relay === 'foreign') throw new Error('CAMERA_RELAY_CHANGED_REVIEW_REQUIRED');
    if (relay === 'owned') await run(['funnel', '--tls-terminated-tcp=10000', 'off']);
  }
  if (claimFile && fs.existsSync(claimFile)) fs.unlinkSync(claimFile);
}
module.exports = { command, inspect, routeState, relayState, enable, disable, withLock };
