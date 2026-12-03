// One installation's web/relay policy. Never resets the device's other Serve/Funnel handlers.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { readJson, writeJson } = require('./deployment.cjs');
const network = require('./network.cjs'), cloudflare = require('./cloudflare.cjs');
const modes = ['local', 'tailscale-private', 'tailscale-public', 'cloudflare'];
function mode(settings) {
  return settings.connection?.mode || (settings.cloudflare?.enabled ? 'legacy-cloudflare' : settings.external?.enabled ? 'legacy-public' : 'local');
}
function relayMode(settings, desired = false) {
  if (!desired && settings.connection && ['pending', 'failed'].includes(settings.connection.phase) && settings.connection.appliedMode !== settings.connection.mode) return settings.connection.previousRelayMode || 'off';
  const selected = mode(settings);
  if (selected === 'tailscale-private') return 'private';
  if (selected === 'tailscale-public' || selected === 'legacy-public' || (selected === 'legacy-cloudflare' && settings.external?.enabled)) return 'public';
  return selected === 'cloudflare' && settings.connection?.cloudflareCamera === 'public' ? 'public' : 'off';
}
async function configure(i, changes) {
  if (!modes.includes(changes.connectionMode) || ![443, 8443].includes(changes.externalPort || 443) || !['off', 'public'].includes(changes.cloudflareCamera || 'off')) throw Error('CONNECTION_MODE_INVALID');
  let plan;
  if (changes.connectionMode === 'cloudflare') plan = await cloudflare.prepare(i, { ...changes, cloudflareEnabled: true });
  if (changes.connectionMode.startsWith('tailscale') || (changes.connectionMode === 'cloudflare' && changes.cloudflareCamera === 'public')) await network.inspect();
  const backup = path.join(i.data, 'backups', 'connection-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex'));
  fs.mkdirSync(backup, { recursive: true });
  fs.copyFileSync(path.join(i.data, 'installation.json'), path.join(backup, 'installation.json'));
  if (fs.existsSync(cloudflare.files(i).token)) fs.copyFileSync(cloudflare.files(i).token, path.join(backup, 'cloudflare-token'));
  const previousMode = mode(i.settings), previousRelayMode = relayMode(i.settings);
  if (plan) cloudflare.save(i, plan);
  i.settings.connection = { mode: changes.connectionMode, port: changes.externalPort || 443, cloudflareCamera: changes.cloudflareCamera || 'off', phase: 'pending', appliedMode: i.settings.connection?.appliedMode || previousMode, previousRelayMode, backup, requestedAt: new Date().toISOString() };
  writeJson(path.join(i.data, 'installation.json'), i.settings);
}
async function rollback(i, options = {}) {
  const net = options.network || network;
  const backup = i.settings.connection?.backup;
  if (typeof backup !== 'string' || !path.resolve(backup).startsWith(path.resolve(i.data, 'backups') + path.sep)) throw Error('CONNECTION_BACKUP_INVALID');
  const previous = readJson(path.join(backup, 'installation.json'));
  if (previous.id !== i.settings.id) throw Error('CONNECTION_BACKUP_IDENTITY_MISMATCH');
  await net.disableWeb(i); await net.disableRelay(i);
  await (options.connector || new cloudflare.Cloudflare(i)).stop();
  if (fs.existsSync(path.join(backup, 'cloudflare-token'))) fs.copyFileSync(path.join(backup, 'cloudflare-token'), cloudflare.files(i).token);
  // If the old policy had two public paths, preserve that exact legacy policy on explicit rollback.
  const selected = mode(previous);
  if (previous.external?.enabled) previous.external = selected === 'tailscale-private' ? await net.enablePrivate(i, previous.external.port) : await net.enable(i, previous.external.port);
  // A network rollback must not revert later CNC/Agent or other installation settings.
  i.settings = { ...i.settings, external: previous.external || { enabled: false }, cloudflare: previous.cloudflare || { enabled: false } };
  if (previous.connection) i.settings.connection = previous.connection; else delete i.settings.connection;
  if (previous.cameraRelay) i.settings.cameraRelay = previous.cameraRelay; else delete i.settings.cameraRelay;
  writeJson(path.join(i.data, 'installation.json'), i.settings);
  return selected;
}
async function reconcile(i, connector, options = {}) {
  const net = options.network || network, cf = options.cloudflare || cloudflare;
  const selected = i.settings.connection;
  if (!selected || selected.phase === 'failed') return selected?.error || null;
  const before = JSON.stringify(i.settings);
  try {
    if (selected.mode === 'cloudflare') {
      const error = await connector.ensure();
      if (error || !cf.status(i).cloudflareReady) return error || 'CLOUDFLARE_STARTING';
    }
    const wantsRelay = relayMode(i.settings, true);
    const relayClaim = path.join(i.data, 'relay-claim.json');
    const oldRelay = fs.existsSync(relayClaim) ? readJson(relayClaim) : i.settings.cameraRelay || (i.settings.external?.relayTarget ? { mode: 'public' } : null);
    if (oldRelay && oldRelay.mode !== wantsRelay) { await net.disableRelay(i); delete i.settings.cameraRelay; delete i.settings.external?.relayTarget; }
    if (selected.mode.startsWith('tailscale')) {
      const state = await net.inspect(), target = `http://127.0.0.1:${i.settings.ports.web}`;
      if (i.settings.external?.enabled && i.settings.external.port !== selected.port) await net.disableWeb(i);
      const privateMode = selected.mode === 'tailscale-private';
      const ready = net.routeState(state.config, state.dns, selected.port, target) === 'owned' && (state.config.AllowFunnel?.[`${state.dns}:${selected.port}`] === true) === !privateMode;
      if (!ready) i.settings.external = await (privateMode ? net.enablePrivate : net.enable)(i, selected.port);
      else i.settings.external = { ...i.settings.external, enabled: true, mode: privateMode ? 'private' : 'public', dns: state.dns, port: selected.port, url: `https://${state.dns}${selected.port === 443 ? '' : ':' + selected.port}` };
    } else {
      await net.disableWeb(i); i.settings.external = { enabled: false };
    }
    if (selected.mode !== 'cloudflare') { i.settings.cloudflare = { ...i.settings.cloudflare, enabled: false }; await connector.stop(); }
    selected.phase = 'configured'; selected.appliedMode = selected.mode; delete selected.error;
    if (JSON.stringify(i.settings) !== before) writeJson(path.join(i.data, 'installation.json'), i.settings);
    return null;
  } catch (error) {
    selected.phase = 'failed'; selected.error = /^[A-Z_]+$/.test(error.message) ? error.message : 'CONNECTION_TRANSITION_FAILED';
    writeJson(path.join(i.data, 'installation.json'), i.settings);
    return selected.error;
  }
}
module.exports = { modes, mode, relayMode, configure, rollback, reconcile };
