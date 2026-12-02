const fs = require('node:fs'), path = require('node:path');
const { installation } = require('./manage.cjs');
const { writeJson, readJson, secret } = require('./deployment.cjs');
const network = require('./network.cjs'), ipc = require('./ipc.cjs'), cloudflare = require('./cloudflare.cjs');
async function status() {
  const i = installation(); let report;
  try { report = readJson(path.join(i.data, 'status.json')); } catch { report = { stage: 'waiting' }; }
  let tailscale = false, externalReady = false; try { const state = await network.inspect(); tailscale = true; externalReady = !!i.settings.external?.enabled && network.routeState(state.config, state.dns, i.settings.external.port, `http://127.0.0.1:${i.settings.ports.web}`) === 'owned' && state.config.AllowFunnel?.[`${state.dns}:${i.settings.external.port}`] === true; } catch {}
  const cf = cloudflare.status(i), legacyUrl = i.settings.external?.enabled ? i.settings.external.url : null;
  return { ...cf, supported: true, localUrl: `http://127.0.0.1:${i.settings.ports.web}`, cncEnabled: i.settings.cncEnabled !== false,
    externalEnabled: !!i.settings.external?.enabled, externalReady, externalPort: i.settings.external?.port || 443, publicUrl: cf.cloudflareUrl || legacyUrl, fallbackUrl: cf.cloudflareUrl ? legacyUrl : null, tailscaleReady: tailscale, report };
}
let busy = false;
async function configure(changes) {
  if (busy) throw new Error('INSTALLATION_CONFIGURATION_BUSY'); busy = true;
  try {
    const initial = installation();
    return await network.withLock(initial, async () => {
    const i = installation();
    if (cloudflare.fields.some(key => Object.hasOwn(changes, key))) {
      if (Object.hasOwn(changes, 'externalEnabled') || Object.hasOwn(changes, 'externalPort')) throw new Error('CLOUDFLARE_SEPARATE_CONFIGURATION_REQUIRED');
      const plan = await cloudflare.prepare(i, changes);
      cloudflare.save(i, plan);
    }
    if (changes.externalEnabled === true) {
      if (i.settings.external?.enabled && changes.externalPort && i.settings.external.port !== changes.externalPort) throw new Error('DISABLE_EXISTING_EXTERNAL_ROUTE_FIRST');
      i.settings.external = { ...i.settings.external, ...await network.enable(i, changes.externalPort || i.settings.external?.port || 443) };
    }
    if (changes.externalEnabled === false && i.settings.external?.enabled) { await network.disable(i); i.settings.external = { enabled: false }; }
    if (typeof changes.cncEnabled === 'boolean') i.settings.cncEnabled = changes.cncEnabled;
    const configurationId = secret().slice(0, 16);
    writeJson(path.join(i.data, 'configuration-pending.json'), { id: configurationId, at: Date.now() });
    writeJson(path.join(i.data, 'installation.json'), i.settings);
    return { accepted: true, configurationId, restartPending: true, publicUrl: i.settings.cloudflare?.enabled ? i.settings.cloudflare.url : i.settings.external?.enabled ? i.settings.external.url : null };
    });
  } finally { busy = false; }
}
async function finishConfiguration(id) {
  const i = installation(), gate = path.join(i.data, 'configuration-pending.json');
  if (fs.existsSync(gate) && readJson(gate).id === id) fs.unlinkSync(gate);
  await ipc.request(`smartthinkingpro-${i.settings.id}`, JSON.stringify({ action: 'reload', secret: i.settings.serviceSecret }), true);
}
module.exports = { status, configure, finishConfiguration };
