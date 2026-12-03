import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
const { Agents } = require('../../../installer/runtime/agents.cjs');
const { retireAgentAutostartSwitch } = require('../../../installer/runtime/deployment.cjs');
const roots: string[] = [];
const machine = { machineId: 'MC-TEST', templateId: 'template', ipAddress: '127.0.0.1', port: 1, isActive: true };
function fixture() {
  const data = path.resolve('output/agent-autostart-test-' + randomUUID()); roots.push(data);
  fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
  const i = { data, release: path.join(data, 'release'), settings: { id: 'a'.repeat(16), ports: { web: 17300, mqtt: 17303 }, cncEnabled: false } };
  let pid = 900000;
  const spawn = vi.fn((_executable: string, _args: string[], _options: any) => Object.assign(new EventEmitter(), { pid: ++pid, exitCode: null as number | null }));
  const manager = new Agents(i, { spawn, peers: async () => [] });
  manager.stop = vi.fn(async (key: string) => { manager.children.get(key).process.exitCode = 0; manager.children.delete(key); });
  return { data, i, manager, spawn };
}
afterEach(() => { for (const root of roots.splice(0)) {
  if (!root.startsWith(path.resolve('output') + path.sep)) throw Error('Unsafe test cleanup');
  fs.rmSync(root, { recursive: true, force: true });
} });
it('starts an active machine even when both legacy disable switches are supplied', async () => {
  const f = fixture();
  expect(await f.manager.reconcile([machine], false)).toBe(1);
  expect(f.spawn).toHaveBeenCalledTimes(1);
  expect(f.spawn.mock.calls[0][1]).toContain('--Agent:Cnc:IpAddress=127.0.0.1');
  expect(f.spawn.mock.calls[0][2]).toMatchObject({ windowsHide: true });
});
it('does not duplicate a running Agent during repeated reconciliation', async () => {
  const f = fixture(); await f.manager.reconcile([machine]); await f.manager.reconcile([machine]);
  expect(f.spawn).toHaveBeenCalledTimes(1); expect(f.manager.stop).not.toHaveBeenCalled();
});
it('excludes inactive machines and stops an Agent when its machine becomes inactive', async () => {
  const f = fixture(); expect(await f.manager.reconcile([{ ...machine, isActive: false }])).toBe(0);
  await f.manager.reconcile([machine]);
  expect(await f.manager.reconcile([{ ...machine, isActive: false }])).toBe(0);
  expect(f.manager.stop).toHaveBeenCalledWith(machine.machineId); expect(f.spawn).toHaveBeenCalledTimes(1);
});
it('restarts an exited Agent automatically while its machine remains active', async () => {
  const f = fixture(); await f.manager.reconcile([machine]);
  f.manager.children.get(machine.machineId).process.exitCode = 1;
  expect(await f.manager.reconcile([machine])).toBe(1);
  expect(f.spawn).toHaveBeenCalledTimes(2);
});
it.each([true, false])('backs up and retires the legacy %s setting without changing other settings', value => {
  const f = fixture(); const settings = { cncEnabled: value, connection: { mode: 'tailscale-private' }, privateSecret: 'preserved-private-value' };
  const original = JSON.stringify(settings);
  fs.writeFileSync(path.join(f.data, 'installation.json'), original);
  const backup = retireAgentAutostartSwitch(settings, f.data);
  expect(fs.readFileSync(path.join(backup, 'installation.json'), 'utf8')).toBe(original);
  expect(settings).toEqual({ connection: { mode: 'tailscale-private' }, privateSecret: 'preserved-private-value' });
  expect(retireAgentAutostartSwitch(settings, f.data)).toBeNull();
  expect(fs.readdirSync(path.join(f.data, 'backups'))).toHaveLength(1);
});
it('does not remove the legacy setting if its original cannot be backed up', () => {
  const f = fixture(), settings = { cncEnabled: false };
  expect(() => retireAgentAutostartSwitch(settings, f.data)).toThrow();
  expect(settings.cncEnabled).toBe(false);
});
