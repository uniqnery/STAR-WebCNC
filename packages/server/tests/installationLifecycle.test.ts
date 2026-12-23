import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import * as cameraSourceModel from '../src/lib/cameraSources';
const deployment = require('../../../installer/runtime/deployment.cjs');
const cleanup = require('../../../installer/runtime/reset.cjs');
const network = require('../../../installer/runtime/network.cjs');
const agents = require('../../../installer/runtime/agents.cjs');
const media = require('../../../installer/runtime/media.cjs');
const ipc = require('../../../installer/runtime/ipc.cjs');
const manager = require('../../../installer/runtime/manage.cjs');
const roots: string[] = [];
it('uses this installation media control port instead of another server default', () => {
  const environment = manager.environment({ version: '2.0.0', release: 'C:/test/release', data: 'C:/test/data', settings: { id: 'test-installation', ports: { mediaApi: 19001 }, external: { enabled: false } } });
  expect(environment.CAMERA_MEDIA_API_PORT).toBe('19001');
  expect(environment.VAPID_PUBLIC_KEY).toBe('');
  expect(environment.VAPID_PRIVATE_KEY).toBe('');
});
it('passes this installation Web Push keys to the API', () => {
  const push = deployment.pushKeys();
  const environment = manager.environment({ version: '2.0.0', release: 'C:/test/release', data: 'C:/test/data', settings: { id: 'test-installation', ports: { mediaApi: 19001 }, external: { enabled: false }, push } });
  expect(environment.VAPID_PUBLIC_KEY).toBe(push.publicKey);
  expect(environment.VAPID_PRIVATE_KEY).toBe(push.privateKey);
});
it('uses newline acknowledgements on Windows named pipes without closing the caller early', async () => {
  const name = 'SmartThinkingPro-check-' + deployment.secret().slice(0, 16);
  const server = ipc.createCommandServer(async (input: string) => { await new Promise(resolve => setTimeout(resolve, 20)); return input === 'authorized' ? 'ok' : 'denied'; });
  await new Promise<void>(resolve => server.listen('\\\\.\\pipe\\' + name, resolve));
  try {
    expect(await ipc.request(name, 'authorized')).toBe(true);
    const early = net.connect('\\\\.\\pipe\\' + name); early.on('error', () => {}); early.on('connect', () => { early.write('authorized\n'); early.destroy(); });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await ipc.request(name, 'authorized')).toBe(true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
it('waits for an acknowledged agent shutdown without reconnecting to its closed control pipe', async () => {
  const name = 'SmartThinkingPro-check-' + deployment.secret().slice(0, 16);
  const process = { exitCode: null as number | null }, manager = new agents.Agents({}); let calls = 0;
  const server = ipc.createCommandServer(() => { calls++; setTimeout(() => { process.exitCode = 0; }, 80); return 'accepted'; });
  await new Promise<void>(resolve => server.listen('\\\\.\\pipe\\' + name, resolve));
  manager.children.set('MC-001', { process, pipe: name });
  try { await Promise.all([manager.stop('MC-001'), manager.stop('MC-001')]); expect(calls).toBe(1); expect(manager.children.size).toBe(0); }
  finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
function fixture() {
  const parent = path.resolve('../../output/reset-test-' + deployment.secret().slice(0, 12));
  roots.push(parent); const app = path.join(parent, 'program'), data = path.join(parent, 'data');
  fs.mkdirSync(app, { recursive: true }); fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
  const settings = { id: 'a'.repeat(16), product: 'SmartThinkingPro', installDirectory: app, accessSecret: 'private-test-secret-long-value', ports: { web: 17300, mqtt: 17303 } };
  deployment.writeJson(path.join(data, 'installation.json'), settings);
  deployment.writeJson(path.join(app, 'install.json'), { installationId: settings.id, data });
  return { parent, app, data, settings, version: '2.0.0.3', release: app };
}
afterEach(() => { for (const root of roots.splice(0)) { if (!root.startsWith(path.resolve('../../output') + path.sep)) throw new Error('unsafe test cleanup'); const link = path.join(root, 'data', 'junction'); if (fs.existsSync(link)) fs.unlinkSync(link); fs.rmSync(root, { recursive: true, force: true }); } });
it('requires explicit reset confirmation and independently matching ownership', async () => {
  const i = fixture(); let called = false;
  await expect(cleanup.reset(i, i.app, 'wrong', async () => { called = true; }, async () => {})).rejects.toThrow('CONFIRMATION');
  expect(called).toBe(false); expect(fs.existsSync(i.data)).toBe(true);
  deployment.writeJson(path.join(i.app, 'install.json'), { installationId: 'b'.repeat(16), data: i.data });
  expect(() => cleanup.validateOwnership(i, i.app)).toThrow('OWNERSHIP');
});
it('removes owned data after service cleanup and preserves redacted diagnostics and foreign data', async () => {
  const i = fixture(), order: string[] = [];
  const foreign = path.join(i.parent, 'other-program.txt'); fs.writeFileSync(foreign, 'keep');
  fs.writeFileSync(path.join(i.data, 'logs', 'server.log'), `rtsp://user:password@camera/stream ${i.settings.accessSecret}`);
  const result = await cleanup.reset(i, i.app, i.settings.id, async () => { order.push('stop'); }, async () => { expect(fs.existsSync(i.data)).toBe(true); order.push('resources'); });
  expect(order).toEqual(['stop', 'resources']); expect(fs.existsSync(i.data)).toBe(false); expect(fs.readFileSync(foreign, 'utf8')).toBe('keep');
  const log = fs.readFileSync(path.join(result.diagnostics, 'server.log'), 'utf8'); expect(log).not.toContain(i.settings.accessSecret); expect(log).not.toContain('user:password');
});
it('refuses directory junctions before any recursive removal', () => {
  const i = fixture(), foreign = path.join(i.parent, 'foreign'); fs.mkdirSync(foreign);
  fs.symlinkSync(foreign, path.join(i.data, 'junction'), process.platform === 'win32' ? 'junction' : 'dir');
  expect(() => cleanup.validateOwnership(i, i.app)).toThrow('REPARSE'); expect(fs.existsSync(foreign)).toBe(true);
});
it('allows its own backup markers but rejects nested data from another installation', () => {
  const i = fixture(), backup = path.join(i.data, 'backups', 'before-update', 'installation.json');
  deployment.writeJson(backup, i.settings); expect(cleanup.validateOwnership(i, i.app).installationId).toBe(i.settings.id);
  deployment.writeJson(backup, { ...i.settings, id: 'b'.repeat(16) });
  expect(() => cleanup.validateOwnership(i, i.app)).toThrow('NESTED_INSTALLATION');
});
it('does not overwrite a Funnel port owned by another service', async () => {
  const calls: string[][] = [];
  const run = async (args: string[]) => { calls.push(args); return JSON.stringify(args[0] === 'status' ? { BackendState: 'Running', Self: { DNSName: 'host.example.ts.net.' } } : { TCP: { '443': { HTTPS: true } }, Web: { 'host.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:5173' } } } } }); };
  await expect(network.enable({ settings: { ports: { web: 17300 } } }, 443, run)).rejects.toThrow('ANOTHER_SERVICE');
  expect(calls.some(args => args.includes('--bg'))).toBe(false);
});
it('removes only an owned HTTPS route while preserving other port handlers', async () => {
  const calls: string[][] = [], config = { TCP: { '443': { HTTPS: true }, '8443': { HTTPS: true } }, Web: { 'host.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:17300' } } } } };
  await network.disable({ settings: { ports: { web: 17300 }, external: { enabled: true, dns: 'host.example.ts.net', port: 443 } } }, async (args: string[]) => { calls.push(args); return JSON.stringify(args[0] === 'status' ? { BackendState: 'Running', Self: { DNSName: 'host.example.ts.net' } } : config); });
  expect(calls).toContainEqual(['funnel', '--https=443', 'off']); expect(calls.flat()).not.toContain('reset'); expect(calls.flat()).not.toContain('--https=8443');
});
it('builds isolated agent endpoints and detects exact conflicting CNC endpoints', () => {
  const machine = { machineId: 'MC-001', templateId: 'template', ipAddress: '192.168.0.4', port: 8193 };
  const args = agents.buildArgs({ settings: { id: 'a'.repeat(16), ports: { mqtt: 17303, web: 17300 } } }, machine);
  expect(args).toContain('--Agent:Mqtt:Port=17303'); expect(args).toContain('--Agent:Collector:TelemetryIntervalMs=220');
  expect(agents.duplicate(machine, [{ id: 1, command: '--Agent:Cnc:IpAddress=192.168.0.40 --Agent:Cnc:Port=8193' }], new Set())).toBe(false);
  expect(agents.duplicate(machine, [{ id: 1, command: '--Agent:Cnc:IpAddress=192.168.0.4 --Agent:Cnc:Port=8193' }], new Set())).toBe(true);
});
it('creates one raw source and encoder for duplicate camera registrations using the server planner', () => {
  const camera = { id: 'camera-1', ipAddress: '192.168.0.60', rtspPort: 554, streamPath: '/stream1', username: 'test', password: 'private' };
  const result = media.configuration([camera, { ...camera, id: 'camera-2' }], { ice: 17308 }, cameraSourceModel);
  const key = cameraSourceModel.cameraSources([camera], true)[0].path; expect(Object.keys(result.paths)).toEqual([key, key + 'raw', key + 'sub', key + 'hd']);
  expect(result.paths[key + 'raw'].source).toContain('test:private@'); expect(result.paths[key + 'raw'].runOnOnline).toBe('');
  expect(result.paths[key + 'sub'].source).toMatch(/\/stream2$/); expect(result.paths[key + 'sub'].runOnOnline).toContain('-c:v copy');
  expect(result.paths[key + 'hd'].runOnDemand).toContain('fps=20'); expect(result.webrtcLocalUDPAddress).toBe(':17308');
  expect(result.hlsAlwaysRemux).toBe(false);
  expect(result.authInternalUsers[0].permissions.map((item: { path?: string }) => item.path).filter(Boolean)).toEqual([key, key + 'hd']);
});
it('keeps the always-on encoder for cameras without a known sub stream', () => {
  const camera = { id: 'camera-1', ipAddress: '192.168.0.61', rtspPort: 554, streamPath: '/h264/ch1/main', username: 'test', password: 'private' };
  const result = media.configuration([camera], { ice: 17308 }, cameraSourceModel);
  const key = cameraSourceModel.cameraSources([camera], true)[0].path; expect(Object.keys(result.paths)).toEqual([key, key + 'raw']);
  expect(result.paths[key + 'raw'].runOnOnline).toContain('fps=20');
  expect(result.authInternalUsers[0].permissions.map((item: { path?: string }) => item.path).filter(Boolean)).toEqual([key]);
});
