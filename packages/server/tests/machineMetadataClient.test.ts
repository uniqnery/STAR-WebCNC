import { beforeEach, expect, it, vi } from 'vitest';
const deps = vi.hoisted(() => ({ getAll: vi.fn(), message: undefined as undefined | ((msg: any) => void), connected: undefined as undefined | (() => void) }));
vi.mock('../../web/src/lib/api', () => ({ machineApi: { getAll: deps.getAll }, alarmApi: { getActive: vi.fn(async () => ({ success: true, data: [] })) }, userActivityApi: {} }));
vi.mock('../../web/src/lib/wsClient', () => ({ wsClient: { isConnected: false, subscribe: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  onMessage: (fn: any) => { deps.message = fn; return () => {}; }, onConnect: (fn: any) => { deps.connected = fn; return () => {}; }, onDisconnect: () => () => {} } }));
import { useMachineStore, type Machine, type TelemetryData } from '../../web/src/stores/machineStore';
const machine = { id: 'db-1', machineId: 'MC-001', name: '1호기 SB-20RII', realtime: { status: 'online', telemetry: { partsCount: 100 } } } as Machine;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  useMachineStore.setState({ machines: [machine], telemetryMap: { 'MC-001': { partsCount: 101 } as TelemetryData }, controlLockMap: {}, error: null });
  deps.getAll.mockResolvedValue({ success: true, data: { items: [{ ...machine, name: '1호기 (SR-20R4A)' }] } });
});
it('refreshes a cached machine name without replacing live telemetry', async () => {
  const before = useMachineStore.getState();
  await before.fetchMachines({ metadataOnly: true });
  const after = useMachineStore.getState();
  expect(after.machines[0].name).toBe('1호기 (SR-20R4A)');
  expect(after.telemetryMap).toBe(before.telemetryMap);
  expect(after.controlLockMap).toEqual(before.controlLockMap);
  expect(after.machines[0].realtime).toBe(machine.realtime);
});
it('discards an older response that arrives after the newest metadata read', async () => {
  let finish!: (value: unknown) => void;
  deps.getAll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const older = useMachineStore.getState().fetchMachines({ metadataOnly: true });
  await useMachineStore.getState().fetchMachines({ metadataOnly: true });
  finish({ success: true, data: { items: [machine] } }); await older;
  expect(useMachineStore.getState().machines[0].name).toBe('1호기 (SR-20R4A)');
});
it('refreshes metadata on change notification and reconnect', async () => {
  useMachineStore.getState().initWebSocket('test-token');
  deps.message!({ type: 'machine_changed', payload: { machineId: 'MC-001' } });
  await vi.waitFor(() => expect(useMachineStore.getState().machines[0].name).toBe('1호기 (SR-20R4A)'));
  deps.connected!();
  expect(deps.getAll).toHaveBeenCalledTimes(2);
});
it('accepts an empty list instead of retaining removed machines', async () => {
  deps.getAll.mockResolvedValue({ success: true, data: { items: [] } });
  await useMachineStore.getState().fetchMachines({ metadataOnly: true });
  expect(useMachineStore.getState().machines).toEqual([]);
});
it('keeps cached names and live data if the refresh fails', async () => {
  deps.getAll.mockRejectedValue(new Error('offline'));
  await useMachineStore.getState().fetchMachines({ metadataOnly: true });
  expect(useMachineStore.getState().machines[0]).toBe(machine);
});

it('updates another user’s owner and expiry from events while preserving live telemetry', async () => {
  const store = useMachineStore.getState();
  store.initWebSocket('test-token');
  const originalTelemetry = store.telemetryMap;
  const expiry = Date.now() + 120_000;
  const publishLock = (expiresAt: number | null) => {
    const controlLock = expiresAt ? { ownerId: 'other', ownerUsername: '다른 작업자', expiresAt: new Date(expiresAt).toISOString() } : null;
    deps.getAll.mockResolvedValue({ success: true, data: { items: [{ ...machine, realtime: { ...machine.realtime, controlLock } }] } });
    deps.message!({ type: 'control_lock_changed', payload: { machineId: 'MC-001' } });
  };
  publishLock(expiry);
  await vi.waitFor(() => expect(useMachineStore.getState().controlLockMap['MC-001']).toEqual({ ownerUsername: '다른 작업자', expiresAt: expiry, isOwner: false }));
  publishLock(expiry + 60_000);
  await vi.waitFor(() => expect(useMachineStore.getState().controlLockMap['MC-001']?.expiresAt).toBe(expiry + 60_000));
  publishLock(null);
  await vi.waitFor(() => expect(useMachineStore.getState().controlLockMap['MC-001']).toBeUndefined());
  expect(useMachineStore.getState().telemetryMap).toBe(originalTelemetry);
});

it('preserves a new 60-second lease on a browser that is 30 seconds ahead', async () => {
  const browserNow = Date.now();
  const serverTime = browserNow - 30_000;
  deps.getAll.mockResolvedValue({ success: true, data: { serverTime, items: [{
    ...machine, realtime: { ...machine.realtime, controlLock: {
      ownerId: 'other', ownerUsername: 'test-id', ownerDisplayName: '작업자 이름',
      expiresAt: new Date(serverTime + 60_000).toISOString(),
    } },
  }] } });
  await useMachineStore.getState().fetchMachines({ metadataOnly: true });
  const lock = useMachineStore.getState().controlLockMap['MC-001'];
  expect(lock.ownerDisplayName).toBe('작업자 이름');
  expect(lock.expiresAt! - Date.now()).toBeGreaterThan(59_000);
  expect(lock.expiresAt! - Date.now()).toBeLessThanOrEqual(60_000);
});
