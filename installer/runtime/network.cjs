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
  const ip = status.TailscaleIPs?.find(value => /^100\./.test(value));
  return { dns, config, ip };
}
async function enablePrivate(i, port = 443, run = command) {
  if (![443, 8443].includes(port)) throw Error('INVALID_HTTPS_PORT');
  const { dns, config } = await inspect(run), target = `http://127.0.0.1:${i.settings.ports.web}`;
  if (routeState(config, dns, port, target) === 'foreign') throw Error('EXTERNAL_PORT_BELONGS_TO_ANOTHER_SERVICE');
  if (i.data) writeJson(path.join(i.data, 'network-claim.json'), { enabled: true, mode: 'private', dns, port, target });
  // Explicitly remove public authorization before enabling private Serve on the same port.
  if (config.AllowFunnel?.[`${dns}:${port}`]) await run(['funnel', `--https=${port}`, 'off']);
  await run(['serve', '--bg', '--yes', `--https=${port}`, target]);
  const after = await inspect(run);
  if (routeState(after.config, dns, port, target) !== 'owned' || after.config.AllowFunnel?.[`${dns}:${port}`] === true) throw Error('PRIVATE_ROUTE_NOT_VERIFIED');
  return { enabled: true, mode: 'private', dns, port, url: `https://${dns}${port === 443 ? '' : ':' + port}`, target };
}
async function disableWeb(i, run = command) {
  const claim = path.join(i.data, 'network-claim.json');
  const routes = [i.settings.external, fs.existsSync(claim) ? readJson(claim) : null].filter(value => value?.enabled);
  if (!routes.length) return;
  for (const route of routes) {
    const { dns, config } = await inspect(run);
    if (route.dns && dns !== route.dns) throw Error('EXTERNAL_IDENTITY_CHANGED');
    const state = routeState(config, dns, route.port, `http://127.0.0.1:${i.settings.ports.web}`);
    if (state === 'foreign') throw Error('EXTERNAL_ROUTE_CHANGED_REVIEW_REQUIRED');
    if (state === 'owned') await run([config.AllowFunnel?.[`${dns}:${route.port}`] ? 'funnel' : 'serve', `--https=${route.port}`, 'off']);
    const after = await inspect(run);
    if (routeState(after.config, dns, route.port, `http://127.0.0.1:${i.settings.ports.web}`) !== 'empty' || after.config.AllowFunnel?.[`${dns}:${route.port}`]) throw Error('OLD_ROUTE_REMOVAL_NOT_VERIFIED');
  }
  if (fs.existsSync(claim)) fs.unlinkSync(claim);
}
async function disableRelay(i, run = command) {
  const file = path.join(i.data, 'relay-claim.json');
  const relay = fs.existsSync(file) ? readJson(file) : i.settings.cameraRelay || (i.settings.external?.relayTarget ? { target: i.settings.external.relayTarget } : null);
  if (!relay?.target) return;
  const { dns, config } = await inspect(run), entry = config.TCP?.['10000'];
  if (relay.dns && relay.dns !== dns) throw Error('EXTERNAL_IDENTITY_CHANGED');
  if (entry && entry.TCPForward !== relay.target) throw Error('CAMERA_RELAY_CHANGED_REVIEW_REQUIRED');
  if (entry) await run([config.AllowFunnel?.[`${dns}:10000`] ? 'funnel' : 'serve', entry.TerminateTLS ? '--tls-terminated-tcp=10000' : '--tcp=10000', 'off']);
  const after = await inspect(run);
  if (after.config.TCP?.['10000'] || after.config.AllowFunnel?.[`${dns}:10000`]) throw Error('OLD_RELAY_REMOVAL_NOT_VERIFIED');
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
async function enableRelay(i, mode, run = command) {
  if (!['private', 'public'].includes(mode)) throw Error('CAMERA_RELAY_MODE_INVALID');
  const { dns, config, ip } = await inspect(run), target = `127.0.0.1:${i.settings.ports.turn}`, entry = config.TCP?.['10000'];
  if (entry && entry.TCPForward !== target) throw Error('CAMERA_RELAY_PORT_BELONGS_TO_ANOTHER_SERVICE');
  if (mode === 'private' && !ip) throw Error('TAILSCALE_PRIVATE_IP_REQUIRED');
  writeJson(path.join(i.data, 'relay-claim.json'), { dns, mode, target });
  if (entry && (!!entry.TerminateTLS !== (mode === 'public') || (config.AllowFunnel?.[`${dns}:10000`] === true) !== (mode === 'public'))) await disableRelay(i, run);
  writeJson(path.join(i.data, 'relay-claim.json'), { dns, mode, target });
  await run([mode === 'public' ? 'funnel' : 'serve', '--bg', '--yes', mode === 'public' ? '--tls-terminated-tcp=10000' : '--tcp=10000', `tcp://${target}`]);
  const after = await inspect(run), actual = after.config.TCP?.['10000'];
  if (!actual || actual.TCPForward !== target || (!!actual.TerminateTLS !== (mode === 'public')) || ((after.config.AllowFunnel?.[`${dns}:10000`] === true) !== (mode === 'public'))) throw Error('CAMERA_RELAY_NOT_VERIFIED');
  return { mode, dns, target, url: mode === 'public' ? `turns:${dns}:10000?transport=tcp` : `turn:${ip}:10000?transport=tcp` };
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
  if (i.settings.connection) { await disableWeb(i, run); await disableRelay(i, run); return; }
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
module.exports = { command, inspect, routeState, relayState, enable, disable, withLock, enablePrivate, disableWeb, enableRelay, disableRelay };
