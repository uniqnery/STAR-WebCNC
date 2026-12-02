// Runs only a new labelled installation fixture; customer/development services are not restarted.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), baseline = path.join(root, 'output/installer-build/payload');
const folder = path.join(root, 'output/startup-repair-check', new Date().toISOString().replace(/[:.]/g, '-'));
const app = path.join(folder, 'Program With Spaces'), data = path.join(folder, 'Data With Spaces');
const bundle = fs.readFileSync(path.join(root, 'output/startup-repair-path.txt'), 'utf8').trim();
const repair = require('../installer/runtime/repair.cjs');
const checks = []; let i, daemon, mqttObserver;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const docker = args => execFileSync('docker.exe', args, { windowsHide: true, encoding: 'utf8', timeout: 30000 }).trim();
const originalContainers = docker(['ps', '--format', '{{.ID}}']).split(/\s+/).filter(Boolean);
function cli(args) { return execFileSync(path.join(app, 'runtime/node.exe'), [path.join(app, 'runtime/manage.cjs'), ...args], { cwd: app, windowsHide: true, timeout: 150000, stdio: 'pipe' }); }
function start(extra = {}) {
  const fd = fs.openSync(path.join(folder, 'daemon.log'), 'a');
  daemon = spawn(path.join(app, 'runtime/node.exe'), [path.join(app, 'runtime/manage.cjs'), 'run'], { cwd: app, windowsHide: true, stdio: ['ignore', fd, fd], env: { ...process.env, ...extra } }); fs.closeSync(fd);
}
async function ready() {
  for (let n = 0; n < 150; n++) {
    let status; try { status = JSON.parse(fs.readFileSync(path.join(data, 'status.json'))); } catch {}
    if (status?.stage === 'failed') throw Error('FIXTURE_STARTUP_FAILED: ' + status.message);
    try { const response = await fetch(base + '/health', { signal: AbortSignal.timeout(2000) }), health = await response.json(); if (response.ok && health.installationId === i.settings.id && health.services.redis && health.services.mqtt && ['ready', 'degraded'].includes(status?.stage)) return health; } catch {}
    await delay(1000);
  }
  throw Error('FIXTURE_STARTUP_TIMEOUT');
}
let base;
async function main() {
  fs.mkdirSync(folder, { recursive: true }); fs.cpSync(baseline, app, { recursive: true });
  cli(['initialize', data]); i = repair.installation(app); base = `http://127.0.0.1:${i.settings.ports.web}`;
  const baselineCheck = `const g=require(process.argv[1]);g.restrictResolution([process.argv[2]]);try{require('node:module').createRequire(process.argv[2]+'/package.json')('web-push');process.exitCode=2}catch(e){console.log(e.message)}`;
  const failure = execFileSync(path.join(app, 'runtime/node.exe'), ['-e', baselineCheck, path.join(root, 'installer/runtime/dependencies.cjs'), path.join(app, 'releases/2.0.0.3/server')], { windowsHide: true, encoding: 'utf8' });
  assert(failure.includes('RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE: web-push'));
  start();
  for (let n = 0; n < 120; n++) {
    if (fs.existsSync(path.join(data, 'schema.json'))) break;
    if (n === 119) throw Error('BASELINE_DATABASE_NOT_PREPARED'); await delay(1000);
  }
  checks.push('original package fails on web-push when development node_modules fallback is blocked');
  const dependency = createRequire(path.join(app, 'releases/2.0.0.3/server/package.json'));
  const db = new (dependency('@prisma/client').PrismaClient)({ datasources: { db: { url: `postgresql://smartthinkingpro:${i.settings.databasePassword}@127.0.0.1:${i.settings.ports.database}/smartthinkingpro` } }, log: [] });
  const password = crypto.randomBytes(20).toString('hex'), username = 'repair_test_' + crypto.randomBytes(4).toString('hex');
  let user;
  try { user = await db.user.create({ data: { username, displayName: '복구 검증', passwordHash: await dependency('bcrypt').hash(password, 10), role: 'HQ_ENGINEER', isApproved: true } }); } finally { await db.$disconnect(); }
  const ownBefore = docker(['ps', '--filter', `label=com.docker.compose.project=smartthinkingpro-${i.settings.id}`, '--format', '{{.ID}}']).split(/\s+/).sort();
  const settingsHash = repair.digest(path.join(data, 'installation.json'));
  const result = await repair.apply(app, bundle, async () => { cli(['stop']); });
  start(); await ready();
  const ownAfter = docker(['ps', '--filter', `label=com.docker.compose.project=smartthinkingpro-${i.settings.id}`, '--format', '{{.ID}}']).split(/\s+/).sort();
  assert.deepEqual(ownBefore, ownAfter); assert.equal(repair.digest(path.join(data, 'installation.json')), settingsHash);
  checks.push('repair backups created; existing database, installation settings and all three container identities preserved');
  for (const route of ['/', '/health', '/settings', '/login']) assert.equal((await fetch(base + route)).status, 200);
  checks.push('local web, health, settings and login page served');
  async function login() { const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, rememberMe: true }) }); const json = await response.json(); assert.equal(response.status, 200); assert.equal(json.data.user.id, user.id); return json.data.accessToken; }
  let token = await login(), headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  checks.push('pre-repair account and password retained; actual login passed');
  const setup = await (await fetch(base + '/api/settings/installation', { headers })).json(); assert.equal(setup.success, true);
  const webpush = dependency('web-push'), vapid = webpush.generateVAPIDKeys(), ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const request = webpush.generateRequestDetails({ endpoint: 'https://example.invalid/push-test', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }, 'offline encryption test', { vapidDetails: { subject: 'mailto:test@example.invalid', publicKey: vapid.publicKey, privateKey: vapid.privateKey } });
  assert(request.body.length > 0); checks.push('web-push and its complete dependency closure load and generate encrypted request without sending a notification');
  const notification = await fetch(base + '/api/notifications/vapid-public-key');
  assert([200, 503].includes(notification.status));
  checks.push(notification.status === 503 ? 'notification API responds NOT_CONFIGURED without VAPID keys; real delivery remains untested' : 'notification public-key API available');
  const templateFile = fs.readdirSync(path.join(root, 'templates')).find(name => name.endsWith('.json'));
  const template = JSON.parse(fs.readFileSync(path.join(root, 'templates', templateFile))); template.templateId = 'REPAIR-ISOLATED-' + crypto.randomBytes(4).toString('hex');
  const imported = await (await fetch(base + '/api/templates', { method: 'POST', headers, body: JSON.stringify(template) })).json(); assert.equal(imported.success, true);
  const probe = require('node:net').createServer(); await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); }); const cncPort = probe.address().port; await new Promise(resolve => probe.close(resolve));
  mqttObserver = dependency('mqtt').connect(`mqtt://127.0.0.1:${i.settings.ports.mqtt}`, { reconnectPeriod: 0 });
  await new Promise((resolve, reject) => { mqttObserver.once('error', reject); mqttObserver.once('connect', () => mqttObserver.subscribe('star-webcnc/agent/+/status', error => error ? reject(error) : resolve())); });
  const machine = await (await fetch(base + '/api/machines', { method: 'POST', headers, body: JSON.stringify({ name: 'ISOLATED LOOPBACK TEST', templateId: imported.data.id, ipAddress: '127.0.0.1', port: cncPort }) })).json(); assert.equal(machine.success, true);
  const agentLog = path.join(data, 'logs', `agent-${machine.data.machineId}.log`);
  for (let n = 0; n < 45; n++) {
    const text = fs.existsSync(agentLog) ? fs.readFileSync(agentLog, 'utf8') : '';
    if (text.includes('Connected to MQTT broker') && text.includes(`Subscribed to command topic: star-webcnc/server/command/${machine.data.machineId}`)) break;
    if (n === 44) throw Error('AGENT_MQTT_CONNECTION_NOT_VERIFIED'); await delay(1000);
  }
  mqttObserver.end(true); mqttObserver = undefined;
  checks.push('isolated Agent started, connected to dedicated MQTT and subscribed to its command topic; no physical CNC contacted');
  assert.equal((await fetch(base + '/api/settings/installation', { method: 'PUT', headers, body: JSON.stringify({ cncEnabled: false }) })).ok, true);
  for (let n = 0; n < 100; n++) { const status = JSON.parse(fs.readFileSync(path.join(data, 'status.json'))); if (status.agentCount === 0) break; if (n === 99) throw Error('AGENT_DID_NOT_STOP'); await delay(1000); }
  cli(['stop']); start(); await ready(); token = await login();
  checks.push('manager, API and isolated Agent stop cleanly; server restart and preserved login verified');
  const log = fs.readFileSync(path.join(data, 'logs/launcher.log'), 'utf8'); assert(log.includes('Server process launch requested')); assert(log.includes('Server ready: health'));
  const report = { at: new Date().toISOString(), folder, base, backup: result.backup, checks, port: i.settings.ports.web, containersPreserved: true, databasePreserved: true, physicalCnc: 'not tested', notificationDelivery: 'not tested', windowsReboot: 'not tested', actualDesktop: 'not tested' };
  fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(root, 'output/startup-repair-integration-result-path.txt'), path.join(folder, 'result.json'));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error.message); fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'failure.json'), JSON.stringify({ checks, message: error.message }, null, 2)); process.exitCode = 1; }).finally(async () => {
  mqttObserver?.end(true);
  if (i) {
    try { cli(['stop']); } catch {}
    // Keep fixture data and containers as evidence. Stop only this fixture's containers.
    try { const ids = docker(['ps', '--filter', `label=com.docker.compose.project=smartthinkingpro-${i.settings.id}`, '--format', '{{.ID}}']).split(/\s+/).filter(Boolean); if (ids.length && ids.every(id => /^[a-f0-9]{12,64}$/.test(id))) docker(['stop', ...ids]); } catch {}
  }
  try { const current = new Set(docker(['ps', '--format', '{{.ID}}']).split(/\s+/)); assert(originalContainers.every(id => current.has(id))); console.log('Existing running containers preserved.'); } catch (error) { console.error(error.message); process.exitCode = 1; }
});
