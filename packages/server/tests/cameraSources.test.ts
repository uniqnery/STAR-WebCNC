import { expect, it, vi } from 'vitest';
import { cameraSourceKey, cameraSources, legacyCameraId, relayPathConfiguration } from '../src/lib/cameraSources';
import { ensureCameraRelay } from '../src/lib/cameraRelay';
const camera = { id: 'a', enabled: true, ipAddress: '192.168.0.60', rtspPort: 554, streamPath: '/stream1', username: 'admin', password: 'private-password' };
it('groups duplicate viewer registrations independently of ID, label, order and password blanks', () => {
  const group = cameraSources([{ ...camera, id: 'z' }, { ...camera, id: 'a', password: '' }], true);
  expect(group).toHaveLength(1); expect(group[0].camera.password).toBe(camera.password);
  expect(group[0].path).toBe(cameraSources([{ ...camera, id: 'renamed' }], true)[0].path);
  expect(relayPathConfiguration(group[0])[group[0].path + 'raw'].source).toContain('private-password@');
});
it('separates actual paths, ports, addresses and accounts and rejects conflicting credentials', () => {
  const variants = [camera, { ...camera, id: 'b', streamPath: '/Stream1' }, { ...camera, id: 'c', rtspPort: 8554 }, { ...camera, id: 'd', ipAddress: '192.168.0.61' }, { ...camera, id: 'e', username: 'other' }];
  expect(cameraSources(variants, true)).toHaveLength(5);
  expect(() => cameraSources([camera, { ...camera, id: 'b', password: 'different' }], true)).toThrow('CAMERA_CREDENTIAL_CONFLICT');
});
it('preserves a legacy binding even if its original display registration is removed or disabled', () => {
  const legacy = { ...camera, id: legacyCameraId, enabled: false, password: '' };
  expect(cameraSources([legacy, camera], false, cameraSourceKey(camera))[0].path).toBe('camera60');
  expect(cameraSources([camera], false, cameraSourceKey(camera))[0].path).toBe('camera60');
  expect(cameraSources([{ ...camera, enabled: false }], true)).toEqual([]);
});
it('serializes concurrent aliases into exactly one relay input creation', async () => {
  const source = cameraSources([{ ...camera, ipAddress: '192.168.9.101' }], true)[0];
  const fetcher = vi.fn(async (_url: any, init?: any) => new Response(null, { status: init?.method === 'POST' ? 200 : 404 }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await Promise.all(Array.from({ length: 10 }, () => ensureCameraRelay(source)));
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST' && JSON.parse(init.body).source.startsWith('rtsp:'))).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});
it('reuses existing paths without restarting the encoder and refuses a direct fallback on relay failure', async () => {
  const source = cameraSources([{ ...camera, ipAddress: '192.168.9.102' }], true)[0];
  const config = relayPathConfiguration(source);
  const fetcher = vi.fn(async (url: any) => new Response(JSON.stringify(config[String(url).split('/').pop()!]), { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  try { await ensureCameraRelay(source); expect(fetcher.mock.calls).toHaveLength(2); }
  finally { vi.unstubAllGlobals(); }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  try { await expect(ensureCameraRelay(cameraSources([{ ...camera, ipAddress: '192.168.9.103' }], true)[0])).rejects.toThrow(); }
  finally { vi.unstubAllGlobals(); }
});
