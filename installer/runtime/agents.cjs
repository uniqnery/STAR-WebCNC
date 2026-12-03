const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { spawn, execFile } = require('node:child_process'), { promisify } = require('node:util');
const { hash } = require('./deployment.cjs');
const exec = promisify(execFile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function peers() {
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'StarWebCNC.Agent.exe' -or ($_.Name -eq 'dotnet.exe' -and $_.CommandLine -match 'StarWebCNC[.]Agent[.]dll') } | ForEach-Object { @{ id=$_.ProcessId; command=$_.CommandLine } }) | ConvertTo-Json -Compress`;
  const output = (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 })).stdout.trim();
  const result = output ? JSON.parse(output) : []; return Array.isArray(result) ? result : [result];
}
function endpoint(machine) {
  if (!/^[a-z0-9_-]{1,64}$/i.test(machine.machineId) || net.isIP(machine.ipAddress) === 0 || !Number.isInteger(machine.port) || machine.port < 1 || machine.port > 65535) throw new Error('AGENT_CONFIGURATION_INVALID');
  return `${machine.ipAddress}:${machine.port}`;
}
function buildArgs(i, machine) {
  endpoint(machine);
  return [`--Agent:AgentId=AGENT-${machine.machineId}`, `--Agent:MachineId=${machine.machineId}`, `--Agent:TemplateId=${machine.templateId}`,
    `--Agent:Cnc:IpAddress=${machine.ipAddress}`, `--Agent:Cnc:Port=${machine.port}`,
    '--Agent:Mqtt:Host=127.0.0.1', `--Agent:Mqtt:Port=${i.settings.ports.mqtt}`, `--Agent:Mqtt:ClientId=${i.settings.id}-${machine.machineId}`,
    `--Agent:Server:BaseUrl=http://127.0.0.1:${i.settings.ports.web}`,
    '--Agent:Collector:StatusIntervalMs=500', '--Agent:Collector:TelemetryIntervalMs=220', '--Agent:Collector:TelemetryDetailIntervalMs=750',
    '--Agent:Collector:PmcIntervalMs=100', '--Agent:Collector:PmcMonitorIntervalMs=1000', '--Agent:Collector:AlarmIntervalMs=1000'];
}
function duplicate(machine, processes, ownPids) {
  return processes.some(peer => !ownPids.has(peer.id) && peer.command?.match(/--Agent:Cnc:IpAddress=([^\s"]+)/)?.[1] === machine.ipAddress && Number(peer.command?.match(/--Agent:Cnc:Port=(\d+)(?=[\s"]|$)/)?.[1]) === machine.port);
}
class Agents {
  constructor(i, dependencies = {}) { this.i = i; this.children = new Map(); this.list = dependencies.peers || peers; this.spawn = dependencies.spawn || spawn; }
  async stop(key) {
    const entry = this.children.get(key); if (!entry) return;
    if (entry.stopping) return entry.stopping;
    entry.stopping = (async () => {
      const { request } = require('./ipc.cjs');
      for (let n = 0; entry.process.exitCode === null && !entry.stopSent && n < 120; n++) {
        entry.stopSent = await request(entry.pipe, 'stop', true); if (!entry.stopSent) await sleep(250);
      }
      for (let n = 0; entry.process.exitCode === null && n < 900; n++) await sleep(100);
      if (entry.process.exitCode === null) throw new Error('AGENT_STILL_RUNNING');
      this.children.delete(key);
    })().catch(error => { entry.stopping = null; throw error; });
    return entry.stopping;
  }
  async stopAll() { for (const key of [...this.children.keys()]) await this.stop(key); }
  async stopOrphans() {
    const { request } = require('./ipc.cjs');
    for (const peer of await this.list()) {
      if (!peer.command?.includes(`--Agent:Mqtt:ClientId=${this.i.settings.id}-`)) continue;
      const key = peer.command.match(/--Agent:MachineId=([a-z0-9_-]+)/i)?.[1];
      if (!key) throw new Error('OWNED_AGENT_IDENTITY_INVALID');
      let sent = false;
      for (let n = 0; n < 900; n++) {
        let alive = true; try { global.process.kill(peer.id, 0); } catch { alive = false; }
        if (!alive) break;
        if (!sent) sent = await request(`SmartThinkingPro-${this.i.settings.id}-${hash(key).slice(0, 16)}`, 'stop', true);
        if (n === 899) throw new Error('OWNED_AGENT_STILL_RUNNING'); await sleep(100);
      }
    }
  }
  async reconcile(machines) {
    const wanted = new Map(machines.filter(machine => machine.isActive !== false).map(machine => [machine.machineId, machine]));
    for (const key of [...this.children.keys()]) {
      const entry = this.children.get(key), next = wanted.get(key);
      if (!next || entry.signature !== hash(JSON.stringify(buildArgs(this.i, next))) || entry.process.exitCode !== null) await this.stop(key);
    }
    const processes = wanted.size ? await this.list() : [], ownPids = new Set([...this.children.values()].map(entry => entry.process.pid));
    const endpoints = new Set();
    for (const [key, machine] of wanted) {
      const address = endpoint(machine); if (endpoints.has(address)) throw new Error('DUPLICATE_CNC_ENDPOINT'); endpoints.add(address);
      if (this.children.has(key)) continue;
      if (duplicate(machine, processes, ownPids)) throw new Error('CNC_ALREADY_CONNECTED_BY_ANOTHER_INSTANCE');
      const args = buildArgs(this.i, machine), pipe = `SmartThinkingPro-${this.i.settings.id}-${hash(key).slice(0, 16)}`;
      const work = path.join(this.i.data, 'agents', key); fs.mkdirSync(work, { recursive: true });
      const fd = fs.openSync(path.join(this.i.data, 'logs', `agent-${key}.log`), 'a');
      const process = this.spawn(path.join(this.i.release, 'agent', 'StarWebCNC.Agent.exe'), args, { cwd: work, windowsHide: true, stdio: ['ignore', fd, fd], env: {
        ...global.process.env, DOTNET_ENVIRONMENT: 'Production', SMART_THINKING_SHUTDOWN_PIPE: pipe, SMART_THINKING_AGENT_DATA: work,
        Logging__EventLog__LogLevel__Default: 'None', Logging__EventLog__LogLevel__StarWebCNC_Agent: 'None' } });
      fs.closeSync(fd); process.on('error', () => {}); this.children.set(key, { process, pipe, signature: hash(JSON.stringify(args)) });
    }
    return this.children.size;
  }
}
module.exports = { Agents, endpoint, buildArgs, duplicate };
