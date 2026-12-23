const { appendLog } = require('./bounded-log.cjs');
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pipeline } = require('node:stream/promises');
const { safeDataDirectory, selectPorts, available, readJson, writeJson, hash, secret, retireAgentAutostartSwitch, ensurePushKeys } = require('./deployment.cjs');
const exec = promisify(execFile), app = path.resolve(__dirname, '..');
const product = readJson(path.join(app, 'product.json'));
const installFile = path.join(app, 'install.json');
const { Agents } = require('./agents.cjs');
const { Media } = require('./media.cjs');
const network = require('./network.cjs');
const cloudflare = require('./cloudflare.cjs');
const ipc = require('./ipc.cjs');
const { StartupState, redact, serverError } = require('./startup-state.cjs');
let child, closing = false;
let dockerLaunched = false;
const delay = ms => new Promise(r => setTimeout(r, ms));
function installation() {
  const install = readJson(installFile);
  const data = safeDataDirectory(app, install.data);
  const settings = readJson(path.join(data, 'installation.json'));
  if (!/^[a-f0-9]{16}$/.test(settings.id) || settings.product !== 'SmartThinkingPro') throw new Error('INSTALLATION_IDENTITY_INVALID');
  return { ...install, data, settings, release: path.join(app, 'releases', install.version), project: `smartthinkingpro-${settings.id}` };
}
function pipeName(i) { return `\\\\.\\pipe\\smartthinkingpro-${i.settings.id}`; }
function log(i, message) {
  try { appendLog(path.join(i.data, 'logs', 'launcher.log'), `${new Date().toISOString()} ${message}\n`); }
  catch (error) { if (error.code !== 'ENOSPC') console.error('Launcher log output failed:', error.code); }
}
async function docker(args, options = {}) {
  try { return await exec('docker.exe', args, { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024, ...options }); }
  catch (error) { throw new Error(`DOCKER_OPERATION_FAILED: ${String(error.stderr || error.message).slice(0, 2000)}`); }
}
const compose = (i, args) => docker(['compose', '-p', i.project, '-f', path.join(i.data, 'compose.json'), ...args]);
function writeCompose(i) {
  const root = i.data.replaceAll('\\', '/'); const s = i.settings;
  const logging = { driver: 'json-file', options: { 'max-size': '20m', 'max-file': '3' } };
  const bind = (folder, target) => `${root}/${folder}:${target}`;
  writeJson(path.join(i.data, 'compose.json'), { services: {
    database: { logging, image: 'postgres:17.6-alpine', restart: 'unless-stopped', environment: { POSTGRES_USER: 'smartthinkingpro', POSTGRES_PASSWORD: s.databasePassword, POSTGRES_DB: 'smartthinkingpro' }, ports: [`127.0.0.1:${s.ports.database}:5432`], volumes: [bind('database', '/var/lib/postgresql/data')] },
    redis: { logging, image: 'redis:7.4.5-alpine', restart: 'unless-stopped', command: ['redis-server', '--appendonly', 'yes'], ports: [`127.0.0.1:${s.ports.redis}:6379`], volumes: [bind('redis', '/data')] },
    mqtt: { logging, image: 'eclipse-mosquitto:2.0.22', restart: 'unless-stopped', ports: [`127.0.0.1:${s.ports.mqtt}:1883`], volumes: [bind('mosquitto.conf', '/mosquitto/config/mosquitto.conf:ro'), bind('mqtt', '/mosquitto/data')] }
  } });
}
function environment(i) {
  const s = i.settings;
  return { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(s.ports.web),
    NODE_PATH: '', NODE_OPTIONS: '',
    PRODUCT_VERSION: i.version, INSTALLATION_ID: s.id, INSTALLATION_ROOT: app,
    DATABASE_URL: `postgresql://smartthinkingpro:${s.databasePassword}@127.0.0.1:${s.ports.database}/smartthinkingpro`,
    REDIS_URL: `redis://127.0.0.1:${s.ports.redis}`, MQTT_BROKER_URL: `mqtt://127.0.0.1:${s.ports.mqtt}`,
    JWT_ACCESS_SECRET: s.accessSecret, JWT_REFRESH_SECRET: s.refreshSecret, HQ_REGISTRATION_CODE: '', HQ_REGISTRATION_CODE_HASH: product.hqRegistrationCodeHash || '',
    COOKIE_SECURE: 'false', CORS_ORIGIN: cloudflare.origins(i).join(','),
    SMART_THINKING_API_PIPE: `SmartThinkingPro-API-${s.id}`, SMART_THINKING_SERVICE_SECRET: s.serviceSecret,
    VAPID_PUBLIC_KEY: s.push?.publicKey || '', VAPID_PRIVATE_KEY: s.push?.privateKey || '',
    SMART_THINKING_SERVER_MAIN: path.join(i.release, 'server', 'dist', 'index.js'),
    CAMERA_SHARED: '1', CAMERA_SETTINGS_FILE: path.join(i.data, 'camera-transport.json'), CAMERA_WHEP_PORT: String(s.ports.whep), CAMERA_HLS_PORT: String(s.ports.hls), CAMERA_RTSP_PORT: String(s.ports.rtsp), CAMERA_MEDIA_API_PORT: String(s.ports.mediaApi),
    DATA_DIR: path.join(i.data, 'files'), PROGRAM_REPOSITORY_ROOT: path.join(i.data, 'files', 'program-repository'),
    TEMPLATES_DIR: path.join(i.data, 'templates'), WEB_DIST_DIR: path.join(i.release, 'web') };
}
async function initialize(dataArg) {
  if (!/^[a-f0-9]{64}$/.test(product.hqRegistrationCodeHash || '')) throw new Error('HQ_REGISTRATION_VERIFIER_MISSING');
  const data = safeDataDirectory(app, dataArg);
  const marker = path.join(data, 'installation.json');
  fs.mkdirSync(data, { recursive: true });
  if (!fs.existsSync(marker)) {
    if (fs.readdirSync(data).length) throw new Error('DATA_DIRECTORY_NOT_EMPTY');
    const ports = await selectPorts(17300, 10);
    writeJson(marker, { product: 'SmartThinkingPro', id: secret().slice(0, 16), ports, databasePassword: secret(), accessSecret: secret(), refreshSecret: secret(), serviceSecret: secret(), turnSecret: secret(), connection: { mode: 'local', appliedMode: 'local', phase: 'ready', port: 443, cloudflareCamera: 'off' } });
  }
  const settings = readJson(marker);
  if (settings.product !== 'SmartThinkingPro') throw new Error('FOREIGN_DATA_DIRECTORY');
  if (settings.installDirectory && path.resolve(settings.installDirectory).toLowerCase() !== app.toLowerCase() && fs.existsSync(path.join(settings.installDirectory, 'install.json'))) throw new Error('DATA_BELONGS_TO_ANOTHER_INSTALLATION');
  retireAgentAutostartSwitch(settings, data);
  // Preserve a private rollback copy before removing the obsolete per-install credential.
  if (Object.hasOwn(settings, 'hqRegistrationCode')) {
    const saved = path.join(data, 'backups', 'hq-registration-' + Date.now());
    fs.mkdirSync(saved, { recursive: true }); fs.copyFileSync(marker, path.join(saved, 'installation.json'));
    const oldInfo = path.join(data, 'initial-registration.txt');
    if (fs.existsSync(oldInfo)) fs.copyFileSync(oldInfo, path.join(saved, 'initial-registration.txt'));
    delete settings.hqRegistrationCode;
  }
  settings.installDirectory = app;
  settings.serviceSecret ||= secret(); settings.turnSecret ||= secret();
  ensurePushKeys(settings);
  if (!settings.ports.whep) { const extra = await selectPorts(17500, 10); for (const key of ['whep', 'hls', 'rtsp', 'mediaApi', 'ice', 'turn']) settings.ports[key] = extra[key]; }
  writeJson(marker, settings);
  const previous = fs.existsSync(installFile) ? readJson(installFile) : null;
  writeJson(installFile, { data, version: product.version, installationId: settings.id, ...(previous?.version !== product.version ? { previousVersion: previous?.version } : { previousVersion: previous?.previousVersion }) });
  const i = installation();
  const operationFile = path.join(data, 'install-operation.json');
  if (fs.existsSync(operationFile)) {
    const operation = readJson(operationFile);
    if (operation.installationId !== settings.id || (operation.targetVersion !== product.version && operation.stage !== 'healthy')) throw Error('UPDATE_JOURNAL_IDENTITY_MISMATCH');
    if (operation.stage === 'prepared') writeJson(operationFile, { ...operation, stage: 'files-installed', installedAt: new Date().toISOString() });
    else if (!previous) writeJson(operationFile, { installationId: settings.id, fromVersion: null, targetVersion: product.version, stage: 'files-installed', installedAt: new Date().toISOString() });
  } else writeJson(operationFile, { installationId: settings.id, fromVersion: previous?.version || null, targetVersion: product.version, stage: 'files-installed', installedAt: new Date().toISOString() });
  for (const dir of ['database', 'redis', 'mqtt', 'templates', 'logs', 'files', 'backups']) fs.mkdirSync(path.join(data, dir), { recursive: true });
  // Templates are supplied separately by HQ. Never seed or replace customer templates here.
  fs.writeFileSync(path.join(data, 'mosquitto.conf'), 'listener 1883\nallow_anonymous true\npersistence true\npersistence_location /mosquitto/data/\nlog_dest stdout\n');
  writeCompose(i);
  const info = path.join(data, 'initial-registration.txt');
  if (!fs.existsSync(info) || fs.readFileSync(info, 'utf8').includes('installation-specific code:')) fs.writeFileSync(info, `Smart Thinking Pro - Initial installation\nOpen: http://127.0.0.1:${settings.ports.web}\nContact HQ to create the initial engineer account using the separately held registration code.\nNo registration credential is included in this guide.\n`);
  fs.writeFileSync(path.join(app, 'Smart Thinking Pro.url'), `[InternetShortcut]\nURL=http://127.0.0.1:${settings.ports.web}\n`);
  fs.writeFileSync(path.join(app, 'install-info.ini'), `[Install]\nId=${settings.id}\nDataDirectory=${data}\n`);
  console.log('Installation configured. Data preserved.');
}
async function database(i) {
  try { await docker(['info', '--format', '{{.ServerVersion}}']); }
  catch (error) {
    if (!dockerLaunched) {
      const desktop = [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'Docker Desktop.exe')].find(file => fs.existsSync(file));
      if (desktop) { spawn(desktop, [], { windowsHide: true, stdio: 'ignore' }).unref(); dockerLaunched = true; }
    }
    throw new Error(`DOCKER_STARTUP_PENDING: ${error.message}`);
  }
  for (const [name, port] of Object.entries(i.settings.ports)) {
    if (name === 'web' || await available(port)) continue;
    const list = (await docker(['ps', '--filter', `label=com.docker.compose.project=${i.project}`, '--format', '{{.Ports}}'])).stdout;
    if (!list.includes(`127.0.0.1:${port}->`)) throw new Error(`PORT_CONFLICT_${name}`);
  }
  await compose(i, ['up', '-d']);
  for (let attempt = 0; attempt < 60; attempt++) {
    try { await compose(i, ['exec', '-T', 'database', 'pg_isready', '-U', 'smartthinkingpro']); break; }
    catch { if (attempt === 59) throw new Error('DATABASE_NOT_READY'); await delay(1000); }
  }
  const { createRequire } = require('node:module');
  const dependency = createRequire(path.join(i.release, 'server', 'package.json'));
  const db = new (dependency('@prisma/client').PrismaClient)({ datasources: { db: { url: environment(i).DATABASE_URL } }, log: [] });
  try {
    const baseline = fs.readFileSync(path.join(i.release, 'schema.sql'), 'utf8'), schemaHash = hash(baseline);
    const stateFile = path.join(i.data, 'schema.json');
    if (!fs.existsSync(stateFile)) {
      const tables = await db.$queryRawUnsafe("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public'");
      if (tables[0].count !== 0) throw new Error('EXISTING_DATABASE_REQUIRES_VERIFIED_MIGRATION');
      const command = ['compose', '-p', i.project, '-f', path.join(i.data, 'compose.json'), 'exec', '-T', 'database', 'psql', '-U', 'smartthinkingpro', '-d', 'smartthinkingpro', '-v', 'ON_ERROR_STOP=1', '--single-transaction'];
      await new Promise((resolve, reject) => {
        const process = spawn('docker.exe', command, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
        process.once('error', reject); process.once('exit', code => code === 0 ? resolve() : reject(new Error('SCHEMA_INITIALIZATION_FAILED')));
        process.stdin.on('error', () => {}); process.stdin.end(baseline);
      });
      writeJson(stateFile, { hash: schemaHash, initializedVersion: product.version });
     } else if (readJson(stateFile).hash !== schemaHash) {
      await require('./schema-update.cjs').migrateSchema(i, product, environment(i), backup, async sql => {
        await new Promise((resolve, reject) => {
          const child = spawn('docker.exe', ['compose', '-p', i.project, '-f', path.join(i.data, 'compose.json'), 'exec', '-T', 'database', 'psql', '-U', 'smartthinkingpro', '-d', 'smartthinkingpro', '-v', 'ON_ERROR_STOP=1', '--single-transaction'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
          child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error('MIGRATION_SQL_FAILED')));
          child.stdin.on('error', () => {}); child.stdin.end(sql);
        });
      }, writeJson);
    }
    // A matching marker alone does not prove that the actual database is compatible.
    require('./update-policy.cjs').verifyDatabase(app, { installed: { ...i, version: product.version } });
    await db.$queryRawUnsafe('SELECT 1');
    // Use the same compiled policy as the API; keep existing company codes intact.
    await require(path.join(i.release, 'server', 'dist', 'auth', 'companyRegistration.js')).initializeCompanyRegistration(db);
  } finally { await db.$disconnect(); }
}
async function sendStop(i) {
  const found = await ipc.request(`smartthinkingpro-${i.settings.id}`, JSON.stringify({ action: 'stop', secret: i.settings.serviceSecret }), true);
  if (!found) { await new Agents(i).stopOrphans(); await stopApi(i); }
  await new cloudflare.Cloudflare(i).stop();
}
async function stopApi(i) {
  const found = await ipc.request(`SmartThinkingPro-API-${i.settings.id}`, i.settings.serviceSecret, true);
  if (!found) return;
  for (let attempt = 0; attempt < 120; attempt++) { if (await available(i.settings.ports.web)) return; await delay(100); }
  throw new Error('API_GRACEFUL_STOP_TIMEOUT');
}
async function removeResources(i) {
  i.settings = readJson(path.join(i.data, 'installation.json'));
  await network.disable(i);
  // Labels keep cleanup usable even if generated Compose files are damaged.
  const ids = (await docker(['ps', '-a', '--filter', `label=com.docker.compose.project=${i.project}`, '--format', '{{.ID}}'])).stdout.trim().split(/\s+/).filter(Boolean);
  if (ids.some(id => !/^[a-f0-9]{12,64}$/.test(id))) throw new Error('RESOURCE_IDENTITY_INVALID');
  if (ids.length) { await docker(['stop', '--time', '20', ...ids]); await docker(['rm', ...ids]); }
  const networks = (await docker(['network', 'ls', '--filter', `label=com.docker.compose.project=${i.project}`, '--format', '{{.ID}}'])).stdout.trim().split(/\s+/).filter(Boolean);
  if (networks.some(id => !/^[a-f0-9]{12,64}$/.test(id))) throw new Error('NETWORK_IDENTITY_INVALID');
  if (networks.length) await docker(['network', 'rm', ...networks]);
  const remaining = (await docker(['ps', '-a', '--filter', `label=com.docker.compose.project=${i.project}`, '--format', '{{.ID}}'])).stdout.trim();
  if (remaining) throw new Error('OWNED_RESOURCES_REMAIN');
}
async function disableStartup() {
  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(app, 'runtime', 'startup.ps1'), '-Action', 'Disable'], { windowsHide: true, timeout: 15000 });
}
async function backup(i) {
  const folder = path.join(i.data, 'backups', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  for (const file of ['installation.json', 'schema.json', 'install-auth.ini']) if (fs.existsSync(path.join(i.data, file))) fs.copyFileSync(path.join(i.data, file), path.join(folder, file));
  fs.cpSync(path.join(i.data, 'templates'), path.join(folder, 'templates'), { recursive: true });
  fs.cpSync(path.join(i.data, 'files'), path.join(folder, 'files'), { recursive: true });
  for (const entry of fs.readdirSync(i.data, { withFileTypes: true })) {
    if (entry.isFile() && !entry.name.endsWith('.tmp')) fs.copyFileSync(path.join(i.data, entry.name), path.join(folder, entry.name));
  }
  if (fs.existsSync(path.join(i.data, 'network'))) fs.cpSync(path.join(i.data, 'network'), path.join(folder, 'network'), { recursive: true });
  if (fs.existsSync(path.join(i.data, 'agents'))) fs.cpSync(path.join(i.data, 'agents'), path.join(folder, 'agents'), { recursive: true });
  if (fs.existsSync(path.join(i.data, 'schema.json'))) {
    await compose(i, ['up', '-d', 'database']);
    await new Promise((resolve, reject) => {
      const proc = spawn('docker.exe', ['compose', '-p', i.project, '-f', path.join(i.data, 'compose.json'), 'exec', '-T', 'database', 'pg_dump', '-U', 'smartthinkingpro', '-d', 'smartthinkingpro', '-Fc'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      proc.on('error', reject); const output = pipeline(proc.stdout, fs.createWriteStream(path.join(folder, 'database.dump')));
      proc.on('exit', code => code === 0 ? output.then(resolve, reject) : reject(new Error('DATABASE_BACKUP_FAILED')));
    });
    require('./update-policy.cjs').verifyBackupArchive(i.settings.id, path.join(folder, 'database.dump'));
  }
  writeJson(path.join(folder, 'complete.json'), { version: readJson(installFile).version, at: new Date().toISOString() });
  console.log('Backup completed.');
}
async function run(i) {
  const agents = new Agents(i), media = new Media(i, docker), connector = new cloudflare.Cloudflare(i);
  const startup = new StartupState();
  let serverLogFrom = 0, crashCounted = false, healthy = false;
  let reloadRequested = false, cycleBusy = false;
  const lock = ipc.createCommandServer(async input => {
      try {
        const command = JSON.parse(input);
        if (command.secret !== i.settings.serviceSecret) return 'denied';
        if (command.action === 'retry') {
          startup.reset();
          writeJson(path.join(i.data, 'status.json'), { stage: 'waiting', checkedAt: new Date().toISOString(), message: 'Startup retry requested.' });
          return 'ok';
        }
        if (command.action === 'reload') { reloadRequested = true; return 'ok'; }
        if (command.action !== 'stop') return 'denied';
        closing = true;
        for (let n = 0; cycleBusy && n < 1000; n++) await delay(100);
        if (cycleBusy) throw new Error('STARTUP_OPERATION_STILL_RUNNING');
        await connector.stop(); await stopApi(i); await agents.stopAll(); await agents.stopOrphans();
        lock.close(); setTimeout(() => process.exit(0), 100).unref(); return 'ok';
      } catch { closing = false; return 'failed'; }
  });
  try { await new Promise((resolve, reject) => { lock.once('error', reject); lock.listen(pipeName(i), resolve); }); }
  catch (error) { if (error.code === 'EADDRINUSE') { await ipc.request(`smartthinkingpro-${i.settings.id}`, JSON.stringify({ action: 'retry', secret: i.settings.serviceSecret }), true); return; } throw error; }
  writeJson(path.join(i.data, 'status.json'), { stage: 'waiting', checkedAt: new Date().toISOString(), message: 'Starting installation services.' });
  let prepared = false, apiSignature = '', db;
  while (!closing) {
    if (startup.blocked) { await delay(1000); continue; }
    cycleBusy = true;
    try {
      if (!prepared) {
        require('./dependencies.cjs').assertInstalled(path.join(i.release, 'server'));
        await agents.stopOrphans(); await stopApi(i); await database(i);
        if (!i.settings.connection && i.settings.external?.enabled) {
          try { i.settings.external = await network.enable(i, i.settings.external.port); writeJson(path.join(i.data, 'installation.json'), i.settings); }
          catch { log(i, 'EXTERNAL_STARTUP_PENDING'); }
        }
        const { createRequire } = require('node:module'), dependency = createRequire(path.join(i.release, 'server', 'package.json'));
        db = new (dependency('@prisma/client').PrismaClient)({ datasources: { db: { url: environment(i).DATABASE_URL } }, log: [] });
        prepared = true;
      }
      i.settings = readJson(path.join(i.data, 'installation.json'));
      const signature = hash(JSON.stringify(environment(i)));
      let configurationPending = false;
      const gate = path.join(i.data, 'configuration-pending.json');
      if (fs.existsSync(gate)) { try { configurationPending = Date.now() - readJson(gate).at < 60000; } catch {} }
      if (reloadRequested && !configurationPending) { await stopApi(i); reloadRequested = false; apiSignature = ''; }
      if (apiSignature && signature !== apiSignature && !configurationPending) { await stopApi(i); apiSignature = ''; }
      if (!child || child.exitCode !== null) {
        if (!await available(i.settings.ports.web)) throw new Error('WEB_PORT_IN_USE');
        const serverLog = path.join(i.data, 'logs', 'server.log');
        serverLogFrom = fs.existsSync(serverLog) ? fs.statSync(serverLog).size : 0;
        crashCounted = false;
        child = spawn(process.execPath, [path.join(app, 'runtime', 'api-host.cjs')], { cwd: path.join(i.release, 'server'), env: environment(i), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const append = chunk => {
          try { if (appendLog(serverLog, chunk)) serverLogFrom = 0; }
          catch (error) { if (error.code !== 'ENOSPC') console.error('Server log output failed:', error.code); }
        };
        child.stdout.on('data', append);
        child.stderr.on('data', append);
        apiSignature = signature;
        child.on('error', error => log(i, `Server process launch failed: ${redact(error.message, i.settings)}`));
        log(i, 'Server process launch requested; waiting for health check.');
      }
      const response = await fetch(`http://127.0.0.1:${i.settings.ports.web}/health`, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error(`SERVER_HEALTH_HTTP_${response.status}`);
      const health = await response.json();
      if (health.installationId !== i.settings.id) throw new Error('SERVER_IDENTITY_MISMATCH');
      if (health.status !== 'ok' || !health.services?.mqtt || !health.services?.redis) throw new Error('SERVER_SERVICES_NOT_READY');
      await db.$queryRawUnsafe('SELECT 1');
      startup.ready();
      const operationFile = path.join(i.data, 'install-operation.json');
      if (fs.existsSync(operationFile)) {
        const operation = readJson(operationFile);
        if (operation.installationId === i.settings.id && operation.targetVersion === i.version && operation.stage !== 'healthy') {
          writeJson(operationFile, { ...operation, stage: 'healthy', verifiedAt: new Date().toISOString(), verificationScope: 'web-health-installation-id-database-redis-mqtt' });
          if (operation.backup) try {
            const count = require('./backup-retention.cjs').keepRecentUpdateBackups(path.join(i.data, 'backups'), i.settings.id, operation.backup);
            if (count) log(i, `Removed ${count} superseded automatic update backups.`);
          } catch { log(i, 'Automatic update backup retention could not complete.'); }
        }
      }
      if (!healthy) { log(i, 'Server ready: health, installation identity, database, Redis and MQTT verified.'); healthy = true; }
      let agentCount = 0, cameraCount = 0, agentError, cameraError;
      try { agentCount = await agents.reconcile(await db.machine.findMany({ where: { isActive: true }, select: { machineId: true, ipAddress: true, port: true, templateId: true } })); } catch (error) { agentCount = [...agents.children.values()].filter(entry => entry.process.exitCode === null).length; agentError = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'AGENT_STARTUP_PENDING'; }
      try { const row = await db.globalSetting.findUnique({ where: { key: 'camera.configs' } }); const cameras = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value; cameraCount = await media.reconcile(Array.isArray(cameras) ? cameras.filter(camera => camera.enabled) : []); } catch { cameraError = 'CAMERA_STARTUP_PENDING'; }
      let connectionError = null;
      if (i.settings.connection) connectionError = await network.withLock(i, async () => {
        i.settings = readJson(path.join(i.data, 'installation.json'));
        return require('./connection.cjs').reconcile(i, connector);
      });
      const cloudflareError = await connector.ensure();
      writeJson(path.join(i.data, 'status.json'), { cloudflareError, connectionError, stage: !health.services.mqtt || !health.services.redis ? 'waiting' : agentError || cameraError || cloudflareError || connectionError ? 'degraded' : 'ready', checkedAt: new Date().toISOString(), agentCount, cameraCount, agentError, cameraError, message: '등록된 설비와 카메라 기동 확인' });
    } catch (error) {
      healthy = false;
      const crashed = child && (child.exitCode !== null || child.signalCode !== null) && !crashCounted;
      if (crashed) crashCounted = true;
      const detail = crashed ? serverError(path.join(i.data, 'logs', 'server.log'), serverLogFrom) : '';
      const reason = new Error(redact(detail || `${error.message}${error.cause?.code ? ` (${error.cause.code})` : ''}`, i.settings));
      const state = startup.failure(reason, !!crashed);
      log(i, `${state.errorCode}: ${state.message}${state.stage === 'failed' ? ' Automatic startup retries paused; open the shortcut to retry after repair.' : ''}`);
      writeJson(path.join(i.data, 'status.json'), { ...state, checkedAt: new Date().toISOString(), agentCount: 0, logDirectory: path.join(i.data, 'logs') });
    }
    finally { cycleBusy = false; }
    await delay(5000);
  }
}
async function main() {
  const action = process.argv[2];
  if (action === 'initialize') return initialize(process.argv[3]);
  const i = installation();
  if (action === 'open') return require('./launcher.cjs').openInstallation(i, app);
  if (action === 'run') return run(i);
  if (action === 'stop') return sendStop(i);
  if (action === 'prepare') {
    const nextVersion = process.argv[3], expectedSchema = process.argv[4];
    if (nextVersion) {
      const old = i.version.split('.').map(Number), next = nextVersion.split('.').map(Number);
      for (let n = 0; n < 4; n++) { if (old[n] > next[n]) throw new Error('DOWNGRADE_REQUIRES_ROLLBACK'); if (old[n] < next[n]) break; }
    }
    if (expectedSchema && fs.existsSync(path.join(i.data, 'schema.json')) && readJson(path.join(i.data, 'schema.json')).hash !== expectedSchema) throw new Error('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
    await sendStop(i); return backup(i);
  }
  if (action === 'backup') return backup(i);
  if (action === 'uninstall') { await disableStartup(); await sendStop(i); await removeResources(i); return; }
  if (action === 'reset-plan') { const plan = require('./reset.cjs').validateOwnership(i, app); fs.writeFileSync(path.join(app, 'reset-preview.ini'), `[Reset]\nId=${plan.installationId}\nDataDirectory=${plan.dataDirectory}\n`); console.log(JSON.stringify(plan)); return; }
  if (action === 'reset') { const result = await require('./reset.cjs').reset(i, app, process.argv[3], async () => { await disableStartup(); await sendStop(i); }, async () => {
    await removeResources(i);
    const volumes = (await docker(['volume', 'ls', '--filter', `label=com.docker.compose.project=${i.project}`, '--format', '{{.Name}}'])).stdout.trim().split(/\s+/).filter(Boolean);
    if (volumes.some(name => !/^[a-z0-9_.-]+$/i.test(name))) throw new Error('VOLUME_IDENTITY_INVALID');
    if (volumes.length) await docker(['volume', 'rm', ...volumes]);
  }); console.log(JSON.stringify(result)); return; }
  if (action === 'rollback') {
    if (!i.previousVersion || !fs.existsSync(path.join(app, 'releases', i.previousVersion))) throw new Error('NO_PREVIOUS_RELEASE');
    const baseline = path.join(app, 'releases', i.previousVersion, 'schema.sql');
    if (!fs.existsSync(path.join(i.data, 'schema.json')) || !fs.existsSync(baseline) || hash(fs.readFileSync(baseline, 'utf8')) !== readJson(path.join(i.data, 'schema.json')).hash) throw Error('ROLLBACK_DATABASE_RESTORE_REQUIRED');
    await sendStop(i); await backup(i);
    writeJson(installFile, { data: i.data, version: i.previousVersion, previousVersion: i.version }); return;
  }
  throw new Error('UNKNOWN_ACTION');
}
if (require.main === module) main().catch(error => {
  let current; try { current = installation(); } catch {}
  const message = redact(error.message, current?.settings);
  if (current) {
    try { fs.mkdirSync(path.join(current.data, 'logs'), { recursive: true }); log(current, `Startup command failed: ${message}`); } catch {}
  }
  console.error(`Smart Thinking Pro: ${message}. Check installation logs.`); process.exitCode = 1;
});
module.exports = { initialize, installation, environment, writeCompose, sendStop };
