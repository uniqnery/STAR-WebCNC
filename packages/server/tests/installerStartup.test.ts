import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const { StartupState, redact, serverError } = require('../../../installer/runtime/startup-state.cjs');
const { openInstallation } = require('../../../installer/runtime/launcher.cjs');
const { openDefaultBrowser } = require('../../../installer/runtime/shell-open.cjs');
const guard = require('../../../installer/runtime/dependencies.cjs');
const { auditDeclarations } = require('../../../tools/verify-runtime-dependencies.cjs');
const roots: string[] = [];
function fixture() {
  const root = path.resolve('output/installer-startup-test-' + randomUUID()); roots.push(root);
  const app = path.join(root, 'Program With Spaces'), data = path.join(root, 'Data With Spaces');
  fs.mkdirSync(path.join(app, 'node_modules'), { recursive: true }); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'status.json'), JSON.stringify({ stage: 'ready' }));
  return { root, app, i: { data, settings: { id: 'test-installation', ports: { web: 17300 } } } };
}
afterEach(() => { for (const root of roots.splice(0)) {
  if (!root.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe test cleanup');
  fs.rmSync(root, { recursive: true, force: true });
} });
it('has complete server runtime declarations and matching workspace lock entries', () => {
  const imports = auditDeclarations(path.resolve('.'));
  expect(imports).toContain('web-push'); expect(imports).toContain('cookie');
});
it('rejects a direct package resolved from a parent directory', () => {
  const { root, app } = fixture();
  fs.mkdirSync(path.join(root, 'node_modules/outer-only'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules/outer-only/index.js'), 'module.exports=1;');
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ dependencies: { 'outer-only': '1.0.0' } }));
  expect(() => guard.assertInstalled(app)).toThrow('RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE');
});
it('rejects nested production dependencies that escape to development node_modules', () => {
  const { root, app } = fixture();
  fs.mkdirSync(path.join(root, 'node_modules/outer-only'), { recursive: true });
  fs.mkdirSync(path.join(app, 'node_modules/inner'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules/outer-only/index.js'), 'module.exports=1;');
  fs.writeFileSync(path.join(app, 'node_modules/inner/index.js'), "module.exports=require('outer-only');");
  const script = "const g=require(process.argv[1]);g.restrictResolution([process.argv[2]]);try{require('node:module').createRequire(process.argv[2]+'/package.json')('inner');process.exitCode=2}catch(e){console.log(e.message)}";
  const output = execFileSync(process.execPath, ['-e', script, path.resolve('installer/runtime/dependencies.cjs'), app], { encoding: 'utf8', windowsHide: true });
  expect(output).toContain('RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE: outer-only');
});
it('bounds repeated server exits and transient startup failures, with explicit retry', () => {
  let now = 0; const monitor = new StartupState({ now: () => now, timeoutMs: 3000, maxCrashes: 3 });
  expect(monitor.failure(new Error('connection refused')).stage).toBe('waiting');
  now = 3001; expect(monitor.failure(new Error('connection refused')).errorCode).toBe('STARTUP_TIMEOUT');
  monitor.reset(); monitor.failure(new Error('exit'), true); monitor.failure(new Error('exit'), true);
  expect(monitor.failure(new Error('exit'), true).errorCode).toBe('SERVER_REPEATED_EXIT');
  monitor.reset(); expect(monitor.blocked).toBe(false); monitor.ready(); expect(monitor.crashes).toBe(0);
});
it('stops immediately for missing dependencies and redacts diagnostic secrets', () => {
  const monitor = new StartupState(); expect(monitor.failure(new Error('RUNTIME_DEPENDENCY_MISSING: web-push')).stage).toBe('failed');
  const text = redact('secret123 rtsp://user:password@camera/stream', { accessSecret: 'secret123' });
  expect(text).not.toContain('secret123'); expect(text).not.toContain('user:password');
});
it('uses the current server attempt error rather than a previous failure', () => {
  const { root } = fixture(), file = path.join(root, 'server.log');
  fs.writeFileSync(file, 'Error: old failure\n'); const from = fs.statSync(file).size;
  fs.appendFileSync(file, "Error: Cannot find module 'web-push'\nRequire stack\n");
  expect(serverError(file, from)).toBe("Error: Cannot find module 'web-push'");
});
it('opens the correct settings URL only after identity, health and services are ready', async () => {
  const { app, i } = fixture(); let clock = 0, requested = '', browsed = '', calls = 0;
  const result = await openInstallation(i, app, { start: async () => {}, now: () => clock, wait: async () => { clock += 1000; },
    fetch: async (url: URL) => { requested = url.href; calls++; return { ok: true, json: async () => ({ status: 'ok', installationId: calls === 1 ? 'another-installation' : i.settings.id, services: { mqtt: true, redis: true } }) }; },
    browse: async (url: string) => { browsed = url; }, notify: async () => { throw Error('Unexpected failure'); } });
  expect(calls).toBe(2); expect(requested).toBe('http://127.0.0.1:17300/health');
  expect(browsed).toBe('http://127.0.0.1:17300/settings'); expect(result).toBe(browsed);
});
it('does not treat HTTP 200 as readiness when Redis or MQTT is unavailable', async () => {
  const { app, i } = fixture(); let clock = 0, message = '', opened = false;
  await expect(openInstallation(i, app, { start: async () => {}, timeoutMs: 2000, now: () => clock, wait: async () => { clock += 1000; },
    fetch: async () => ({ ok: true, json: async () => ({ status: 'ok', installationId: i.settings.id, services: { redis: false, mqtt: true } }) }),
    browse: async () => { opened = true; }, notify: async (text: string) => { message = text; } })).rejects.toThrow('STARTUP_WAIT_TIMEOUT');
  expect(opened).toBe(false); expect(message).toContain(path.join(i.data, 'logs'));
});
it('hands a URL to the registered browser without waiting for Explorer or browser exit', async () => {
  let command = '', args: string[] = [], settings: any;
  await openDefaultBrowser('http://127.0.0.1:17300/settings', { execFile: (file: string, values: string[], opts: any, done: (error: any) => void) => {
    command = file; args = values; settings = opts; done(null);
  } });
  expect(command.toLowerCase()).toContain('windowspowershell');
  expect(command).not.toContain('explorer');
  expect(args.at(-1)).toContain('Start-Process -FilePath $env:STP_BROWSER_TARGET');
  expect(args.at(-1)).not.toContain('-Wait');
  expect(args.join(' ')).not.toContain('http://');
  expect(settings.env.STP_BROWSER_TARGET).toBe('http://127.0.0.1:17300/settings');
  expect(settings.windowsHide).toBe(true); expect(settings.timeout).toBe(15000);
});
it('passes URL metacharacters as data and rejects nonlocal or non-HTTP targets', async () => {
  let environment: any;
  await openDefaultBrowser("http://127.0.0.1:17300/settings?q=';$(example)&x=1", { execFile: (_file: string, values: string[], opts: any, done: (error: any) => void) => {
    expect(values.join(' ')).not.toContain('example'); environment = opts.env; done(null);
  } });
  expect(environment.STP_BROWSER_TARGET).toContain('example');
  for (const value of ['https://example.com/', 'file:///C:/Windows/', 'http://user:password@127.0.0.1/'])
    expect(() => openDefaultBrowser(value)).toThrow('BROWSER_URL_INVALID');
});
it('uses the real browser helper after readiness and does not emit a false startup error', async () => {
  const { app, i } = fixture(); let opened = 0, notified = false;
  const result = await openInstallation(i, app, { start: async () => {},
    fetch: async () => ({ ok: true, json: async () => ({ status: 'ok', installationId: i.settings.id, services: { redis: true, mqtt: true } }) }),
    browserOptions: { execFile: (_file: string, _args: string[], _options: any, done: (error: any) => void) => { opened++; done(null); } },
    notify: async () => { notified = true; } });
  expect(result).toBe('http://127.0.0.1:17300/settings'); expect(opened).toBe(1); expect(notified).toBe(false);
});
it('distinguishes a browser handoff failure from server startup and shows the manual URL', async () => {
  const { app, i } = fixture(); let message = '', started = 0;
  await expect(openInstallation(i, app, { start: async () => { started++; },
    fetch: async () => ({ ok: true, json: async () => ({ status: 'ok', installationId: i.settings.id, services: { redis: true, mqtt: true } }) }),
    browserOptions: { execFile: (_file: string, _args: string[], _options: any, done: (error: any) => void) => done(Error('No browser association')) },
    notify: async (text: string) => { message = text; } })).rejects.toThrow('BROWSER_OPEN_FAILED');
  expect(started).toBe(1); expect(message).toContain('The server is ready');
  expect(message).toContain('http://127.0.0.1:17300/settings'); expect(message).not.toContain('STARTUP_WAIT_TIMEOUT');
});
it('surfaces an actionable failure without an endless wait', async () => {
  const { app, i } = fixture(); let notified = '';
  fs.writeFileSync(path.join(i.data, 'status.json'), JSON.stringify({ stage: 'failed', errorCode: 'RUNTIME_DEPENDENCY_MISSING', message: 'web-push' }));
  await expect(openInstallation(i, app, { start: async () => {}, fetch: async () => { throw Error('Should not request'); }, notify: async (text: string) => { notified = text; } })).rejects.toThrow('web-push');
  expect(notified).toContain('server.log'); expect(notified).toContain('No database or Docker volume was deleted');
});
