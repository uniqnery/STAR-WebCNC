// Disposable installation-test instance. Does not read the development .env or contact CNCs.
const fs = require('node:fs'), path = require('node:path'), { spawn, execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const product = require('../installer/product.json');
const root = path.resolve(__dirname, '..'), fixture = path.join(root, 'output', 'installation-smoke', 'fixture-' + product.version);
const app = path.join(fixture, 'Program Files Test', 'SmartThinkingPro'), data = path.join(fixture, 'Data Test');
const payload = path.join(root, 'output', 'installer-build', 'payload');
let daemon, settings, base, active = false;
const wait = ms => new Promise(r => setTimeout(r, ms));
const checks = [];
checks.push = function(...items) { const count = Array.prototype.push.apply(this, items); fs.writeFileSync(path.join(fixture, 'progress.json'), JSON.stringify(this)); return count; };
function cli(args) { return execFileSync(path.join(app, 'runtime', 'node.exe'), [path.join(app, 'runtime', 'manage.cjs'), ...args], { windowsHide: true, stdio: 'pipe', timeout: 240000 }).toString(); }
function start() {
  const fd = fs.openSync(path.join(fixture, 'test-launcher.log'), 'a');
  daemon = spawn(path.join(app, 'runtime', 'node.exe'), [path.join(app, 'runtime', 'manage.cjs'), 'run'], { cwd: app, windowsHide: true, stdio: ['ignore', fd, fd] }); fs.closeSync(fd); active = true;
}
async function ready() {
  for (let n = 0; n < 180; n++) {
    try { const response = await fetch(base + '/health', { signal: AbortSignal.timeout(1500) }); const health = await response.json(); if (health.installationId === settings.id && health.services.mqtt && health.services.redis) return; } catch {}
    await wait(1000);
  }
  throw new Error('ISOLATED_SERVER_NOT_READY');
}
async function main() {
  const packagedHash = require(path.join(payload, 'product.json')).hqRegistrationCodeHash;
  if (!/^[a-f0-9]{64}$/.test(packagedHash || '')) throw new Error('HQ_REGISTRATION_VERIFIER_MISSING');
  require('./hq-registration.cjs').readPrivateCode(root, packagedHash);
  require('./hq-registration.cjs').assertPublicPayload(root, payload, packagedHash);
  require('./verify-runtime-dependencies.cjs').auditPayload(path.join(payload, 'releases', product.version, 'server'));
  if (fs.existsSync(fixture) && !process.argv.includes('--resume')) throw new Error('Disposable fixture already exists; preserve its results or explicitly resume');
  fs.mkdirSync(fixture, { recursive: true });
  const hadData = fs.existsSync(path.join(data, 'installation.json'));
  fs.cpSync(payload, app, { recursive: true });
  cli(['initialize', data]);
  settings = JSON.parse(fs.readFileSync(path.join(data, 'installation.json'), 'utf8'));
  base = `http://127.0.0.1:${settings.ports.web}`;
  if (!settings.cncEnabled || settings.ports.web === 3000 || settings.ports.database === 5432) throw new Error('INSTANCE_ISOLATION_FAILED');
  checks.push('custom paths with spaces / independent ports / CNC functionality enabled with no machines');
  start(); console.log('Starting isolated Docker services and fresh database...'); await ready();
  if (!hadData) {
    const { createRequire } = require('node:module');
    const dependency = createRequire(path.join(app, 'releases', product.version, 'server', 'package.json'));
    const db = new (dependency('@prisma/client').PrismaClient)({ datasources: { db: { url: `postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro` } }, log: [] });
    try { if ((await Promise.all([db.user.count(), db.template.count(), db.machine.count(), db.auditLog.count()])).some(count => count !== 0)) throw new Error('NEW_INSTALLATION_NOT_EMPTY'); } finally { await db.$disconnect(); }
    if (fs.readdirSync(path.join(data, 'templates')).length) throw new Error('BUNDLED_TEMPLATES_FOUND');
    checks.push('new installation has zero accounts, machines, templates and audit history');
  }
  const html = await (await fetch(base + '/login')).text(); if (!html.includes('<div id="root"')) throw new Error('STATIC_WEB_MISSING'); checks.push('built web app served by packaged server');
  const username = 'install_test_' + randomBytes(4).toString('hex'), password = randomBytes(24).toString('hex');
  const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const registration = await post('/api/auth/register', { username, displayName: '설치 시험', password, registrationCode: require('./hq-registration.cjs').readPrivateCode(root, require(path.join(app, 'product.json')).hqRegistrationCodeHash) });
  if (registration.status !== 201) throw new Error('ISOLATED_REGISTRATION_FAILED'); checks.push('HQ registration with separately held 12-character credential');
  let login = await post('/api/auth/login', { username, password, rememberMe: true });
  const result = await login.json(); if (!result.success || !result.data.accessToken) throw new Error('ISOLATED_LOGIN_FAILED');
  const userId = result.data.user.id, cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!cookie || /; Secure(?:;|$)/i.test(login.headers.get('set-cookie'))) throw new Error('LOCAL_SESSION_COOKIE_INVALID');
  const refresh = await fetch(base + '/api/auth/refresh', { method: 'POST', headers: { Cookie: cookie } }); if (!refresh.ok) throw new Error('ISOLATED_REFRESH_FAILED'); checks.push('login and persistent session cookie on local HTTP');
  const machineList = await (await fetch(base + '/api/machines', { headers: { Authorization: `Bearer ${result.data.accessToken}` } })).json();
  if (!machineList.success || !Array.isArray(machineList.data?.items) || machineList.data.items.length !== 0) throw new Error('UNEXPECTED_CNC_CONFIGURATION'); checks.push('fresh installation has no registered machines');
  const externalFolder = path.join(root, 'templates');
  const external = JSON.parse(fs.readFileSync(path.join(externalFolder, fs.readdirSync(externalFolder).find(name => name.endsWith('.json'))), 'utf8'));
  external.templateId = 'HQ-INSTALLATION-TEST-' + randomBytes(4).toString('hex');
  const headers = { Authorization: `Bearer ${result.data.accessToken}`, 'Content-Type': 'application/json' };
  const imported = await (await fetch(base + '/api/templates', { method: 'POST', headers, body: JSON.stringify(external) })).json();
  if (!imported.success || !isDeepStrictEqual(imported.data.counterConfig, external.counterConfig ?? {}) || !isDeepStrictEqual(imported.data.toolLifeConfig, external.toolLifeConfig ?? {})) throw new Error('HQ_TEMPLATE_IMPORT_LOST_FIELDS');
  const importedId = imported.data.id;
  checks.push('HQ imports separately managed template with counter and tool-life settings');
  const setupResponse = await (await fetch(base + '/api/settings/installation', { headers })).json();
  if (!setupResponse.success || !setupResponse.data.supported || setupResponse.data.templates !== 1) throw new Error('INSTALLATION_SETUP_STATUS_FAILED');
  checks.push('HQ initial setup checklist is available');
  if (process.argv.includes('--external-test')) {
    const network = require('../installer/runtime/network.cjs'), before = await network.inspect();
    const publicTarget = `http://127.0.0.1:${settings.ports.web}`;
    if (network.routeState(before.config, before.dns, 8443, publicTarget) !== 'empty') throw new Error('EXTERNAL_TEST_PORT_ALREADY_IN_USE');
    const enabled = await (await fetch(base + '/api/settings/installation', { method: 'PUT', headers, body: JSON.stringify({ externalEnabled: true, externalPort: 8443 }) })).json();
    if (!enabled.success) throw new Error('EXTERNAL_TEST_SETUP_FAILED');
    const publicUrl = enabled.data.publicUrl;
    for (let n = 0; n < 30; n++) { try { const health = await (await fetch(publicUrl + '/health', { signal: AbortSignal.timeout(3000) })).json(); if (health.installationId === settings.id) break; } catch {} if (n === 29) throw new Error('EXTERNAL_HTTPS_UNREACHABLE'); await wait(1000); }
    const externalLogin = await fetch(publicUrl + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, rememberMe: true }) });
    if (!externalLogin.ok || !/; Secure(?:;|$)/i.test(externalLogin.headers.get('set-cookie') || '')) throw new Error('EXTERNAL_HTTPS_COOKIE_NOT_SECURE');
    await ready();
    const disabled = await (await fetch(base + '/api/settings/installation', { method: 'PUT', headers, body: JSON.stringify({ externalEnabled: false }) })).json();
    if (!disabled.success) throw new Error('EXTERNAL_TEST_CLEANUP_FAILED');
    const after = await network.inspect();
    if (network.routeState(after.config, after.dns, 8443, publicTarget) !== 'empty' || JSON.stringify(after.config.TCP?.['443']) !== JSON.stringify(before.config.TCP?.['443']) || JSON.stringify(after.config.Web?.[`${before.dns}:443`]) !== JSON.stringify(before.config.Web?.[`${before.dns}:443`])) throw new Error('EXTERNAL_TEST_CHANGED_OTHER_SERVICE');
    await ready(); checks.push('temporary HTTPS 8443 login and Secure cookie verified; route removed and existing 443 preserved');
  }
  const { available } = require('../installer/runtime/deployment.cjs');
  if (!await available(1)) throw new Error('LOOPBACK_TEST_PORT_OCCUPIED');
  const machineResponse = await (await fetch(base + '/api/machines', { method: 'POST', headers, body: JSON.stringify({ name: 'ISOLATED LOOPBACK ONLY', templateId: importedId, ipAddress: '127.0.0.1', port: 1 }) })).json();
  if (!machineResponse.success) throw new Error('TEST_MACHINE_REGISTRATION_FAILED');
  for (let n = 0; n < 45; n++) { let report; try { report = JSON.parse(fs.readFileSync(path.join(data, 'status.json'), 'utf8')); } catch {} if (report?.agentCount === 1) break; if (n === 44) throw new Error('REGISTERED_AGENT_NOT_STARTED'); await wait(1000); }
  const pause = await fetch(base + '/api/settings/installation', { method: 'PUT', headers, body: JSON.stringify({ cncEnabled: false }) });
  if (!pause.ok) throw new Error('AGENT_PAUSE_CONFIGURATION_FAILED');
  for (let n = 0; n < 120; n++) { let report; try { report = JSON.parse(fs.readFileSync(path.join(data, 'status.json'), 'utf8')); } catch {} if (report?.agentCount === 0 && report.stage === 'ready' && !report.agentError) break; if (n === 119) throw new Error('AGENT_GRACEFUL_SHUTDOWN_FAILED'); await wait(1000); }
  await ready();
  const removeMachine = await fetch(base + '/api/machines/' + machineResponse.data.id, { method: 'DELETE', headers });
  if (!removeMachine.ok) throw new Error('TEST_MACHINE_CLEANUP_FAILED');
  checks.push('registered loopback agent starts and stops gracefully; no physical CNC contacted');
  const cameraId = 'isolated-test-camera';
  const cameraResponse = await fetch(base + '/api/camera/configs', { method: 'PUT', headers, body: JSON.stringify([{ id: cameraId, name: 'SYNTHETIC ONLY', ipAddress: '127.0.0.1', rtspPort: 554, streamPath: '/stream1', username: '', password: '', enabled: true }]) });
  if (!cameraResponse.ok) throw new Error('TEST_CAMERA_REGISTRATION_FAILED');
  for (let n = 0; n < 90; n++) { let report; try { report = JSON.parse(fs.readFileSync(path.join(data, 'status.json'), 'utf8')); } catch {} if (report?.cameraCount === 1) break; if (n === 89) throw new Error('SHARED_MEDIA_NOT_STARTED'); await wait(1000); }
  const mediaId = execFileSync('docker.exe', ['ps', '--filter', `label=com.docker.compose.project=smartthinkingpro-${settings.id}`, '--filter', 'label=com.docker.compose.service=media', '--format', '{{.ID}}'], { windowsHide: true, encoding: 'utf8' }).trim();
  if (!/^[a-f0-9]{12,64}$/.test(mediaId)) throw new Error('MEDIA_CONTAINER_ID_INVALID');
  const sourceModel = require(path.join(app, 'releases', product.version, 'server/dist/lib/cameraSources.js'));
  const streamPath = sourceModel.cameraSources([{ id: cameraId, ipAddress: '127.0.0.1', rtspPort: 554, streamPath: '/stream1', username: '', password: '', enabled: true }], true)[0].path;
  const synthetic = spawn('docker.exe', ['exec', mediaId, 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=20', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'baseline', '-g', '20', '-t', '15', '-f', 'rtsp', '-rtsp_transport', 'tcp', 'rtsp://127.0.0.1:8554/' + streamPath], { windowsHide: true, stdio: 'ignore' });
  let playlistReady = false;
  for (let n = 0; n < 15; n++) { try { const playlist = await fetch(base + '/api/camera/' + cameraId + '/hls/index.m3u8', { headers, signal: AbortSignal.timeout(2000) }); if (playlist.ok && (await playlist.text()).includes('#EXTM3U')) { playlistReady = true; break; } } catch {} await wait(500); }
  if (!playlistReady) throw new Error('GENERIC_CAMERA_HLS_NOT_AVAILABLE');
  const playback = await (await fetch(base + '/api/camera/' + cameraId + '/playback', { headers })).json();
  if (!playback.success || playback.data.mode !== 'webrtc') throw new Error('GENERIC_CAMERA_WEBRTC_NOT_ENABLED');
  synthetic.kill();
  await fetch(base + '/api/camera/configs', { method: 'PUT', headers, body: '[]' });
  checks.push('new camera ID provisions shared media; authenticated HLS receives synthetic 1280x720 video and WebRTC is enabled');
  fs.writeFileSync(path.join(data, 'files', 'installation-test.txt'), 'preserve during repair and uninstall');
  await wait(500);
  cli(['prepare', product.version, require('../output/installer-build/payload/product.json').schemaHash]); active = false;
  const backups = fs.readdirSync(path.join(data, 'backups'));
  if (!backups.some(name => fs.existsSync(path.join(data, 'backups', name, 'complete.json')) && fs.existsSync(path.join(data, 'backups', name, 'database.dump')))) throw new Error('BACKUP_DID_NOT_COMPLETE');
  checks.push('pre-repair database dump / pg_restore list / configuration and files backup');
  cli(['initialize', data]); start(); await ready();
  login = await post('/api/auth/login', { username, password }); const repaired = await login.json();
  if (repaired.data?.user.id !== userId) throw new Error('REPAIR_DID_NOT_PRESERVE_ACCOUNT'); checks.push('repair keeps account identity and settings');
  const preserved = await (await fetch(base + '/api/templates/' + importedId)).json();
  if (!preserved.success || preserved.data.templateId !== external.templateId) throw new Error('REPAIR_LOST_HQ_TEMPLATE');
  checks.push('repair preserves the HQ-installed template instead of reseeding');
  let downgradeBlocked = false; try { cli(['prepare', '1.0.0.0', 'invalid']); } catch { downgradeBlocked = true; }
  if (!downgradeBlocked) throw new Error('DOWNGRADE_NOT_BLOCKED'); checks.push('older version rejected');
  cli(['uninstall']); active = false;
  const remaining = execFileSync('docker.exe', ['ps', '-a', '--filter', `label=com.docker.compose.project=smartthinkingpro-${settings.id}`, '--format', '{{.ID}}'], { windowsHide: true, encoding: 'utf8' }).trim();
  if (remaining) throw new Error('OWNED_CONTAINERS_NOT_REMOVED');
  if (!fs.existsSync(path.join(data, 'files', 'installation-test.txt')) || !fs.existsSync(path.join(data, 'schema.json'))) throw new Error('UNINSTALL_REMOVED_DATA'); checks.push('uninstall stops only owned containers and preserves data');
  cli(['initialize', data]); start(); await ready();
  login = await post('/api/auth/login', { username, password }); const reinstalled = await login.json();
  if (reinstalled.data?.user.id !== userId) throw new Error('REINSTALL_DID_NOT_PRESERVE_ACCOUNT'); checks.push('reinstall reconnects preserved database');
  cli(['uninstall']); active = false;
  const oldId = settings.id;
  cli(['initialize', data]); start(); await ready();
  let wrongResetBlocked = false; try { cli(['reset', 'wrong-id']); } catch { wrongResetBlocked = true; }
  if (!wrongResetBlocked || !fs.existsSync(data)) throw new Error('RESET_CONFIRMATION_NOT_ENFORCED');
  fs.writeFileSync(path.join(data, 'install-auth.ini'), '[Installation]\nKeyHash=' + fs.readFileSync(path.join(root, 'installer/install-key.sha256'), 'utf8').trim() + '\n');
  // Simulate a broken generated file: cleanup must use independently checked ownership labels.
  fs.writeFileSync(path.join(data, 'compose.json'), '{damaged-test-file');
  const resetResult = JSON.parse(cli(['reset', oldId])); active = false;
  if (fs.existsSync(data) || fs.existsSync(path.join(app, 'install.json')) || !fs.existsSync(path.join(resetResult.diagnostics, 'diagnostic.json'))) throw new Error('FULL_RESET_INCOMPLETE');
  checks.push('full reset requires confirmation, removes owned data after damaged Compose, and preserves sanitized diagnostics');
  cli(['initialize', data]); settings = JSON.parse(fs.readFileSync(path.join(data, 'installation.json'), 'utf8')); base = `http://127.0.0.1:${settings.ports.web}`;
  if (settings.id === oldId || fs.existsSync(path.join(data, 'install-auth.ini')) || fs.readdirSync(path.join(data, 'templates')).length) throw new Error('RESET_DID_NOT_RETURN_TO_NEW_INSTALL');
  start(); await ready();
  const emptyTemplates = await (await fetch(base + '/api/templates')).json();
  const oldLogin = await post('/api/auth/login', { username, password });
  if (emptyTemplates.data?.length !== 0 || oldLogin.status !== 401) throw new Error('OLD_DATA_SURVIVED_FULL_RESET');
  cli(['reset', settings.id]); active = false;
  checks.push('reinstall after full reset creates a new installation ID and has no previous accounts or templates');
  const report = { success: true, checks, cncHardwareContacted: false, dataPreservationAndFullResetVerified: true, measuredAt: new Date().toISOString() };
  fs.writeFileSync(path.join(fixture, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
  if (fs.existsSync(path.join(fixture, 'failure.json'))) fs.unlinkSync(path.join(fixture, 'failure.json'));
}
main().catch(error => { fs.writeFileSync(path.join(fixture, 'failure.json'), JSON.stringify({ checks, error: error.message }, null, 2)); console.error('Installation smoke test failed. Inspect ignored output/installation-smoke/fixture/failure.json.'); process.exitCode = 1; }).finally(() => { if (active) { try { cli(['uninstall']); } catch { daemon?.kill(); } } });
