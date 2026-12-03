import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const network = require('../../../installer/runtime/network.cjs');
const connection = require('../../../installer/runtime/connection.cjs');
const roots: string[] = [];
function fixture(mode = 'tailscale-private') {
  const data = path.resolve('output/connection-test-' + randomUUID()); roots.push(data); fs.mkdirSync(data, { recursive: true });
  const dns = 'test.example.ts.net', target = 'http://127.0.0.1:17300';
  const i: any = { data, settings: { id: 'a'.repeat(16), ports: { web: 17300, turn: 17309 }, cloudflare: { enabled: false }, external: { enabled: true, dns, port: 443, url: 'https://' + dns }, connection: { mode, appliedMode: 'legacy-public', previousRelayMode: 'public', phase: 'pending', port: 443, cloudflareCamera: 'off' } } };
  const config: any = { TCP: { '443': { HTTPS: true } }, Web: { [dns + ':443']: { Handlers: { '/': { Proxy: target } } } }, AllowFunnel: { [dns + ':443']: true } };
  const calls: string[][] = [];
  async function run(args: string[]) {
    calls.push(args);
    if (args[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: dns + '.' }, TailscaleIPs: ['100.100.20.1'] });
    if (args[1] === 'status') return JSON.stringify(config);
    const web = args.find(value => value.startsWith('--https='));
    const port = web?.split('=')[1] || '10000';
    if (args.includes('off')) {
      delete config.TCP[port]; delete config.Web[dns + ':' + port]; delete config.AllowFunnel[dns + ':' + port];
    } else {
      config.TCP[port] = web ? { HTTPS: true } : { TCPForward: '127.0.0.1:17309', ...(args.includes('--tls-terminated-tcp=10000') ? { TerminateTLS: dns } : {}) };
      if (web) config.Web[dns + ':' + port] = { Handlers: { '/': { Proxy: target } } };
      config.AllowFunnel[dns + ':' + port] = args[0] === 'funnel';
    }
    return '';
  }
  fs.writeFileSync(path.join(data, 'installation.json'), JSON.stringify(i.settings));
  const net = { ...network, inspect: () => network.inspect(run), enable: (i: any, port: number) => network.enable(i, port, run), enablePrivate: (i: any, port: number) => network.enablePrivate(i, port, run), disableWeb: (i: any) => network.disableWeb(i, run), disableRelay: (i: any) => network.disableRelay(i, run) };
  const connector = { stop: vi.fn(async () => {}), ensure: vi.fn(async () => null) };
  return { i, config, dns, calls, run, net, connector };
}
afterEach(() => { for (const root of roots.splice(0)) { if (!root.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe cleanup'); fs.rmSync(root, { recursive: true, force: true }); } });
it('revokes public web authorization and removes a public relay before confirming private web', async () => {
  const f = fixture(); f.config.TCP['10000'] = { TerminateTLS: f.dns, TCPForward: '127.0.0.1:17309' }; f.config.AllowFunnel[f.dns + ':10000'] = true;
  f.i.settings.external.relayTarget = '127.0.0.1:17309';
  expect(await connection.reconcile(f.i, f.connector, { network: f.net })).toBeNull();
  expect(f.config.AllowFunnel[f.dns + ':443']).toBe(false); expect(f.config.TCP['10000']).toBeUndefined();
  expect(f.i.settings.connection).toMatchObject({ phase: 'configured', appliedMode: 'tailscale-private' });
  expect(f.connector.stop).toHaveBeenCalled(); expect(f.calls.some(args => args.includes('reset'))).toBe(false);
});
it('creates a private TCP TURN route without Funnel or TLS termination and returns a private-only URL', async () => {
  const f = fixture(); const relay = await network.enableRelay(f.i, 'private', f.run);
  expect(relay.url).toBe('turn:100.100.20.1:10000?transport=tcp');
  expect(f.config.AllowFunnel[f.dns + ':10000']).toBe(false); expect(f.config.TCP['10000'].TerminateTLS).toBeUndefined();
  expect(f.calls.filter(args => args[0] === 'funnel' && args[1] !== 'status')).toHaveLength(0);
});
it('changes a public relay to private and verifies removal of its public authorization', async () => {
  const f = fixture(); await network.enableRelay(f.i, 'public', f.run); await network.enableRelay(f.i, 'private', f.run);
  expect(f.config.AllowFunnel[f.dns + ':10000']).toBe(false); expect(f.config.TCP['10000'].TerminateTLS).toBeUndefined();
});
it('does not overwrite another service on the requested web port', async () => {
  const f = fixture(); f.config.Web[f.dns + ':443'].Handlers['/'].Proxy = 'http://127.0.0.1:9999';
  expect(await connection.reconcile(f.i, f.connector, { network: f.net })).toBe('EXTERNAL_PORT_BELONGS_TO_ANOTHER_SERVICE');
  expect(f.i.settings.connection.phase).toBe('failed'); expect(f.config.AllowFunnel[f.dns + ':443']).toBe(true);
  expect(f.calls.filter(args => args[1] !== 'status' && args[0] !== 'status')).toHaveLength(0);
});
it('does not overwrite a foreign camera relay', async () => {
  const f = fixture(); f.config.TCP['10000'] = { TCPForward: '127.0.0.1:9999' };
  await expect(network.enableRelay(f.i, 'private', f.run)).rejects.toThrow('BELONGS_TO_ANOTHER_SERVICE');
  expect(f.config.TCP['10000'].TCPForward).toBe('127.0.0.1:9999');
});
it('keeps the old public web route until the new Cloudflare origin is verified', async () => {
  const f = fixture('cloudflare'); f.connector.ensure.mockResolvedValue('CLOUDFLARE_STARTING');
  expect(await connection.reconcile(f.i, f.connector, { network: f.net })).toBe('CLOUDFLARE_STARTING');
  expect(f.config.AllowFunnel[f.dns + ':443']).toBe(true); expect(f.i.settings.connection.phase).toBe('pending');
  f.connector.ensure.mockResolvedValue(null);
  expect(await connection.reconcile(f.i, f.connector, { network: f.net, cloudflare: { status: () => ({ cloudflareReady: true }) } })).toBeNull();
  expect(f.config.TCP['443']).toBeUndefined(); expect(f.i.settings.external.enabled).toBe(false);
});
it('can disable this installation web route while leaving an unrelated service intact', async () => {
  const f = fixture('local'); f.config.TCP['8443'] = { HTTPS: true }; f.config.Web[f.dns + ':8443'] = { Handlers: { '/': { Proxy: 'http://127.0.0.1:9999' } } };
  expect(await connection.reconcile(f.i, f.connector, { network: f.net })).toBeNull();
  expect(f.config.TCP['443']).toBeUndefined(); expect(f.config.TCP['8443']).toBeDefined();
});
it('backs up the old policy and only queues an explicitly selected local transition', async () => {
  const f = fixture(); delete f.i.settings.connection;
  const original = JSON.stringify(f.i.settings); fs.writeFileSync(path.join(f.i.data, 'installation.json'), original);
  await connection.configure(f.i, { connectionMode: 'local' });
  expect(fs.readFileSync(path.join(f.i.settings.connection.backup, 'installation.json'), 'utf8')).toBe(original);
  expect(f.i.settings.connection.phase).toBe('pending'); expect(f.calls).toEqual([]);
});
it('preserves the previous video transport during a pending web transition', () => {
  const f = fixture('cloudflare');
  expect(connection.relayMode(f.i.settings)).toBe('public'); expect(connection.relayMode(f.i.settings, true)).toBe('off');
  f.i.settings.connection.phase = 'configured'; expect(connection.relayMode(f.i.settings)).toBe('off');
});
it('restores only network settings while retaining unrelated operational settings', async () => {
  const f = fixture();
  f.i.settings.connection.mode = 'local'; f.i.settings.connection.phase = 'configured'; f.i.settings.external = { enabled: false };
  fs.writeFileSync(path.join(f.i.data, 'installation.json'), JSON.stringify(f.i.settings));
  await connection.configure(f.i, { connectionMode: 'local' });
  f.i.settings.serviceSecret = 'current-private-service-secret';
  const restored = await connection.rollback(f.i, { network: f.net, connector: f.connector });
  expect(restored).toBe('local'); expect(f.i.settings.serviceSecret).toBe('current-private-service-secret');
  expect(f.i.settings.connection.mode).toBe('local'); expect(f.i.settings.external.enabled).toBe(false);
});
