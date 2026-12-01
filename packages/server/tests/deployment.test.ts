import { afterEach, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
const { safeDataDirectory, selectPorts, hash, verifyInstallKey } = require('../../../installer/runtime/deployment.cjs');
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
