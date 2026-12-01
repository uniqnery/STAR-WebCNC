// Loopback CNC endpoint only; real Agent process, fake template API, local MQTT.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const mqtt = require('mqtt');
const root = path.resolve(__dirname, '..');
const folder = path.join(root, 'output/template-identity/offline-agent-' + randomBytes(6).toString('hex'));
fs.mkdirSync(folder, { recursive: true });
const id = randomUUID(), machine = 'MC-9898', key = 'offline-test-fixed-key';
const template = { id, templateId: 'OFFLINE_IDENTITY_TEST', counterSourceKey: key, version: '1', updatedAt: new Date().toISOString() };
const pipe = 'SmartThinkingPro-' + randomBytes(8).toString('hex') + '-' + randomBytes(8).toString('hex');
const client = mqtt.connect('mqtt://127.0.0.1:1883', { clientId: 'identity-test-' + randomUUID(), reconnectPeriod: 0 });
const api = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ success: true, data: template })); });
let child;
const replies = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  try {
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('error', reject); });
    await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
    await client.subscribeAsync(`star-webcnc/agent/${machine}/command/result`);
    client.on('message', (_, bytes) => { const message = JSON.parse(bytes.toString()); replies.set(message.correlationId, message); });
    const log = fs.openSync(path.join(folder, 'agent.log'), 'a');
    const publish = path.join(root, 'output/template-identity/agent');
    child = spawn('dotnet.exe', [path.join(publish, 'StarWebCNC.Agent.dll'), '--Agent:MachineId=' + machine, '--Agent:AgentId=IDENTITY-TEST-' + randomUUID(),
      '--Agent:TemplateId=' + id, '--Agent:Cnc:IpAddress=127.0.0.1', '--Agent:Cnc:Port=1', '--Agent:Cnc:TimeoutSeconds=1', '--Agent:Cnc:RetryCount=1',
      '--Agent:Server:BaseUrl=http://127.0.0.1:' + api.address().port, '--Agent:Mqtt:Host=127.0.0.1', '--Agent:Mqtt:Port=1883'],
      { cwd: publish, windowsHide: true, env: { ...process.env, SMART_THINKING_AGENT_DATA: folder, SMART_THINKING_SHUTDOWN_PIPE: pipe, Logging__EventLog__LogLevel__Default: 'None' }, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    child.on('error', error => { console.error(error.message); });
    let result;
    for (let i = 0; i < 15; i++) {
      const correlationId = randomUUID();
      await client.publishAsync('star-webcnc/server/command/' + machine, JSON.stringify({ command: 'GET_TEMPLATE_IDENTITY', correlationId, machineId: machine }));
      for (let j = 0; j < 10 && !replies.has(correlationId); j++) await delay(100);
      result = replies.get(correlationId);
      if (result?.status === 'success') break;
    }
    assert.equal(result?.status, 'success', 'NO_OFFLINE_IDENTITY_REPLY');
    assert.equal(result.result.id, id);
    assert.equal(result.result.counterSourceKey, key);
    assert.equal(result.result.stableReference, true);
    assert.equal(result.result.identityVersion, 1);
    const queuedId = randomUUID();
    await client.publishAsync('star-webcnc/server/command/' + machine, JSON.stringify({ command: 'RELOAD_TEMPLATE', correlationId: queuedId, machineId: machine }));
    await delay(1000);
    assert(!replies.has(queuedId), 'RELOAD_MUST_REMAIN_IN_FOCAS_QUEUE');
    fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify({ offlineIdentity: true, matchingUuidAndKey: true, reloadStillQueued: true, cncEndpoint: '127.0.0.1:1', realCncCommands: false }, null, 2));
    console.log(JSON.stringify({ offlineIdentity: 'passed', cncDependentReloadUnchanged: true, evidence: folder }));
  } finally {
    if (child && child.exitCode === null) {
      await new Promise(resolve => {
        const socket = net.connect('\\\\.\\pipe\\' + pipe);
        socket.once('connect', () => socket.write('stop\n'));
        socket.once('data', () => { socket.end(); resolve(); });
        socket.once('error', resolve); socket.setTimeout(1500, () => { socket.destroy(); resolve(); });
      });
      for (let i = 0; i < 60 && child.exitCode === null; i++) await delay(100);
      if (child.exitCode === null) child.kill();
    }
    await client.endAsync(true);
    await new Promise(resolve => api.close(resolve));
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
