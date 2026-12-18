// Windows logon coordinator for the staff web on loopback:5180.
const fs = require('node:fs');
const { appendLog } = require('../installer/runtime/bounded-log.cjs');
const path = require('node:path');
const net = require('node:net');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { parseEnv } = require('node:util');

const exec = promisify(execFile);
const root = path.resolve(__dirname, '..');
const runtime = path.join(root, 'agent-runtime', 'startup');
const enabledFile = path.join(runtime, 'enabled');
const server = path.join(root, 'packages', 'server');
const web = path.join(root, 'packages', 'web');
const staff = path.join(root, 'output', 'staff-development', '20261206164908');
const publicWeb = path.join(staff, 'public-web');
const envFile = path.join(server, '.env');
const supervisor = path.join(staff, 'staff-agents.cjs');
const windows = process.env.SystemRoot || 'C:\\Windows';
const powershell = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const installStartup = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'SmartThinkingPro', 'runtime', 'startup.ps1');
const dockerRoots = [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DockerDesktop'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Docker', 'Docker'),
].filter(Boolean);
const dockerDesktop = dockerRoots.map(dir => path.join(dir, 'Docker Desktop.exe')).find(file => fs.existsSync(file));
const dockerCli = dockerRoots.map(dir => path.join(dir, 'resources', 'bin', 'docker.exe')).find(file => fs.existsSync(file));
const pending = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function log(message) {
  appendLog(path.join(runtime, 'startup.log'), `${new Date().toISOString()} ${message}\n`);
}

async function command(file, args, timeout = 20000) {
  return (await exec(file, args, { cwd: root, windowsHide: true, timeout })).stdout.trim();
}

function listening(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const finish = result => { socket.destroy(); resolve(result); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}

function launch(key, file, args, cwd, env = process.env, retryMs = 30000) {
  if (Date.now() - (pending.get(key) ?? 0) < retryMs) return;
  const output = path.join(runtime, `${key}.log`);
  const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const write = chunk => {
    try { appendLog(output, chunk); }
    catch (error) { if (error.code !== 'ENOSPC') console.error(`${key}: log write failed`, error.code); }
  };
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.on('error', () => log(`${key}: launch failed`));
  child.unref();
  child.stdout.unref?.();
  child.stderr.unref?.();
  pending.set(key, Date.now());
  log(`${key}: start requested`);
}

function checkPaths() {
  if (!dockerDesktop || !dockerCli) throw new Error('DOCKER_NOT_INSTALLED');
  if (![envFile, supervisor, path.join(publicWeb, 'index.html')].every(file => fs.existsSync(file))) {
    throw new Error('STAFF_FILES_MISSING');
  }
  const config = parseEnv(fs.readFileSync(envFile, 'utf8'));
  const expected = [
    ['DATABASE_URL', '17401', '/stp_staff_20261206164908'],
    ['REDIS_URL', '17402'],
    ['MQTT_BROKER_URL', '17403'],
  ];
  for (const [key, port, database] of expected) {
    const url = URL.parse(config[key] ?? '');
    if (!url || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== port
      || (database && url.pathname !== database)) throw new Error('STAFF_CONFIG_MISMATCH');
  }
  if ((config.PORT || '3000') !== '3000') throw new Error('STAFF_CONFIG_MISMATCH');
  return { ...process.env, ...config, NODE_ENV: 'development' };
}

async function installedAutostart() {
  if (!fs.existsSync(installStartup)) return false;
  const result = await command(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', installStartup, '-Action', 'Status']);
  const status = JSON.parse(result);
  if (typeof status.enabled !== 'boolean') throw new Error('INSTALL_STARTUP_STATUS_UNKNOWN');
  return status.enabled;
}

async function agentState() {
  const script = String.raw`
    $agents = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {
      $_.Name -eq 'StarWebCNC.Agent.exe' -or
      ($_.Name -eq 'dotnet.exe' -and $_.CommandLine -match 'StarWebCNC[.]Agent[.]dll')
    })
    $staff = @($agents | Where-Object {
      $_.CommandLine -match '--Agent:Mqtt:ClientId=stp-staff-development-20261206164908-(MC-00[123])(?=["\s]|$)'
    })
    $ids = @($staff | ForEach-Object {
      if ($_.CommandLine -match '--Agent:MachineId=(MC-00[123])(?=["\s]|$)') { $Matches[1] }
    })
    [pscustomobject]@{ other = $agents.Count - $staff.Count; ids = $ids } | ConvertTo-Json -Compress`;
  return JSON.parse(await command(powershell, ['-NoProfile', '-NonInteractive', '-Command', script]));
}

// A busy PC can make one `docker info` miss its timeout. Launching Docker Desktop while its engine runs
// only pops up the dashboard, so it is started only after repeated failures with no engine process.
const DOCKER_FAILURES_BEFORE_START = 3;
let dockerFailures = 0;
async function dockerEngineRunning() {
  try {
    const list = await command(path.join(windows, 'System32', 'tasklist.exe'), ['/FI', 'IMAGENAME eq com.docker.backend.exe', '/NH', '/FO', 'CSV']);
    return /"com\.docker\.backend\.exe"/i.test(list);
  } catch { return false; }
}

async function cycle(env) {
  try { await command(dockerCli, ['info', '--format', '{{.ServerVersion}}']); dockerFailures = 0; }
  catch {
    dockerFailures++;
    if (dockerFailures >= DOCKER_FAILURES_BEFORE_START && !await dockerEngineRunning()) {
      launch('docker', dockerDesktop, [], path.dirname(dockerDesktop), process.env, 120000);
    }
    return { stage: 'waiting', component: 'docker', failures: dockerFailures };
  }

  for (const [service, port] of [['database', 17401], ['redis', 17402], ['mqtt', 17403]]) {
    if (await listening(port)) continue;
    await command(dockerCli, ['compose', '--env-file', path.join(root, 'docker', '.env.development.local'),
      '-f', path.join(root, 'docker', 'docker-compose.development.yml'), '-p', 'stp-development', 'start', service], 60000);
    if (!await listening(port)) return { stage: 'waiting', component: service };
  }

  if (!await listening(3000)) {
    launch('api', process.execPath, ['--import', 'tsx', 'src/index.ts'], server, env);
    return { stage: 'waiting', component: 'api' };
  }
  const response = await fetch('http://127.0.0.1:3000/health', { signal: AbortSignal.timeout(3000) });
  const health = await response.json();
  if (!response.ok || health.status !== 'ok' || health.installationId || !health.services?.mqtt || !health.services?.redis) {
    return { stage: 'waiting', component: 'api-health' };
  }

  if (!await listening(5180)) {
    launch('web', process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      'preview', '--host', '127.0.0.1', '--port', '5180', '--strictPort', '--outDir', publicWeb], web);
    return { stage: 'waiting', component: 'web-5180' };
  }
  const landing = await fetch('http://127.0.0.1:5180/', { signal: AbortSignal.timeout(3000) });
  const expected = fs.readFileSync(path.join(publicWeb, 'index.html'), 'utf8');
  const entry = expected.match(/src="([^"]+\.js)"/)?.[1];
  if (!landing.ok || !entry || !(await landing.text()).includes(entry)) return { stage: 'blocked', component: 'web-5180' };

  const state = await agentState();
  if (state.other || await installedAutostart() || await listening(17300)) {
    if (state.ids.length) await command(process.execPath, [supervisor, 'stop']);
    return { stage: 'blocked', component: 'agent', code: 'OTHER_AGENT_OR_INSTALL_ACTIVE' };
  }
  if (state.ids.length === 3 && new Set(state.ids).size === 3) {
    return { stage: 'ready', port: 5180, agentCount: 3 };
  }
  if (new Set(state.ids).size !== state.ids.length) return { stage: 'blocked', component: 'agent', code: 'DUPLICATE_STAFF_AGENTS' };
  launch('staff-agents', process.execPath, [supervisor], staff, env);
  return { stage: 'waiting', component: 'staff-agents', agentCount: state.ids.length };
}

async function main() {
  fs.mkdirSync(runtime, { recursive: true });
  const env = checkPaths();
  const lock = net.createServer();
  const suffix = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 10);
  await new Promise((resolve, reject) => {
    lock.once('error', reject);
    lock.listen(`\\\\.\\pipe\\star-webcnc-startup-${suffix}`, resolve);
  });
  try {
    let previous = '', previousDiskWarning;
    while (fs.existsSync(enabledFile)) {
      let report;
      try { report = await cycle(env); }
      catch (error) {
        const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'STAFF_DEPENDENCY_UNAVAILABLE';
        report = { stage: 'waiting', code };
      }
      const text = JSON.stringify(report);
      if (text !== previous) { log(text); previous = text; }
      let disk;
      try {
        const drive = path.parse(root).root;
        const { bavail, bsize } = fs.statfsSync(drive);
        const availableBytes = bavail * bsize;
        const low = availableBytes < 3 * 1024 ** 3;
        disk = { drive, availableBytes, low };
        if (low !== previousDiskWarning && (low || previousDiskWarning)) {
          log(low ? 'DEVELOPMENT_DISK_SPACE_LOW' : 'DEVELOPMENT_DISK_SPACE_RECOVERED');
        }
        previousDiskWarning = low;
      } catch { /* Disk reporting must not stop supervision. */ }
      fs.writeFileSync(path.join(runtime, 'status.json'), JSON.stringify({ ...report, disk, checkedAt: new Date().toISOString() }));
      await sleep(15000);
    }
  } finally { lock.close(); }
}

async function check() {
  checkPaths();
  console.log(JSON.stringify({
    nodeVersion: process.version,
    dockerDesktop,
    dockerCli,
    staffWeb: 5180,
    installedAutostart: await installedAutostart(),
    agents: await agentState(),
  }));
}

const action = process.argv[2] === '--check-paths' ? check : main;
action().catch(error => {
  if (error.code === 'EADDRINUSE') return;
  const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'STAFF_STARTUP_CHECK_FAILED';
  if (action === main) log(code);
  else console.error(code);
  process.exitCode = 1;
});
