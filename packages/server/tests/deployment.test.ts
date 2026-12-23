import { afterEach, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
const { safeDataDirectory, selectPorts, hash, verifyInstallKey, pushKeys, ensurePushKeys } = require('../../../installer/runtime/deployment.cjs');
const webpush = require('web-push');
let server: net.Server | undefined;
afterEach(async () => { if (server?.listening) await new Promise<void>(r => server!.close(() => r())); server = undefined; });
it('rejects overlapping program/data directories and drive roots', () => {
  const parent = path.join(os.tmpdir(), 'smart-thinking-install-test'), app = path.join(parent, 'app');
  expect(() => safeDataDirectory(app, app)).toThrow();
  expect(() => safeDataDirectory(app, path.join(app, 'data'))).toThrow();
  expect(() => safeDataDirectory(app, parent)).toThrow();
  expect(() => safeDataDirectory(app, path.parse(app).root)).toThrow();
  expect(safeDataDirectory(app, path.join(parent, 'data'))).toBe(path.join(parent, 'data'));
});
it('avoids an occupied port without touching the existing listener', async () => {
  server = net.createServer(); await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  const occupied = (server.address() as net.AddressInfo).port;
  const ports = await selectPorts(occupied);
  expect(Object.values(ports)).not.toContain(occupied);
  expect(new Set(Object.values(ports)).size).toBe(4); expect(server.listening).toBe(true);
});
it('accepts grouped keys, rejects missing/wrong keys and checks the verifier only', () => {
  const canonical = 'ABCD'.repeat(8), fingerprint = hash(canonical);
  expect(verifyInstallKey(canonical, fingerprint)).toBe(true);
  expect(verifyInstallKey(' abcd-abcd-abcd-abcd-abcd-abcd-abcd-abcd\n', fingerprint)).toBe(true);
  expect(verifyInstallKey('', fingerprint)).toBe(false);
  expect(verifyInstallKey('WXYZ'.repeat(8), fingerprint)).toBe(false);
  expect(verifyInstallKey(canonical, 'bad verifier')).toBe(false);
  expect(verifyInstallKey('0'.repeat(32), fingerprint)).toBe(false);
});

it('creates per-installation Web Push keys that web-push accepts', () => {
  for (let n = 0; n < 20; n++) {
    const keys = pushKeys();
    expect(Buffer.from(keys.publicKey, 'base64url')).toHaveLength(65);
    expect(Buffer.from(keys.privateKey, 'base64url')).toHaveLength(32);
    expect(() => webpush.setVapidDetails('mailto:noreply@example.com', keys.publicKey, keys.privateKey)).not.toThrow();
  }
  expect(pushKeys().privateKey).not.toBe(pushKeys().privateKey);
});
it('creates Web Push keys once and keeps them on later updates', () => {
  const settings: { push?: { publicKey: string; privateKey: string } } = {};
  expect(ensurePushKeys(settings)).toBe(true);
  const first = { ...settings.push };
  expect(ensurePushKeys(settings)).toBe(false);
  expect(settings.push).toEqual(first);
  const broken = { push: { publicKey: '', privateKey: 'x' } };
  expect(ensurePushKeys(broken)).toBe(true);
  expect(broken.push.publicKey).not.toBe('');
});
