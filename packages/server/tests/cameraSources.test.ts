import { expect, it, vi } from 'vitest';
import { cameraSourceKey, cameraSources, highQualityPath, legacyCameraId, relayPathConfiguration, subStreamPath } from '../src/lib/cameraSources';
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
    // One publisher, main input, sub input and on-demand high quality path; each created once.
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(4);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST' && JSON.parse(init.body).source.startsWith('rtsp:'))).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});
it('reuses existing paths without restarting the encoder and refuses a direct fallback on relay failure', async () => {
  const source = cameraSources([{ ...camera, ipAddress: '192.168.9.102' }], true)[0];
  const config = relayPathConfiguration(source);
  const fetcher = vi.fn(async (url: any) => new Response(JSON.stringify(config[String(url).split('/').pop()!]), { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  try { await ensureCameraRelay(source); expect(fetcher.mock.calls).toHaveLength(4); }
  finally { vi.unstubAllGlobals(); }
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  try { await expect(ensureCameraRelay(cameraSources([{ ...camera, ipAddress: '192.168.9.103' }], true)[0])).rejects.toThrow(); }
  finally { vi.unstubAllGlobals(); }
});
it('copies the sub stream by default and encodes the main stream only on demand', () => {
  const source = cameraSources([camera], true)[0], config = relayPathConfiguration(source) as Record<string, Record<string, unknown>>;
  expect(Object.keys(config)).toEqual([source.path, source.path + 'raw', source.path + 'sub', source.path + 'hd']);
  expect(config[source.path + 'raw']).toMatchObject({ runOnOnline: '', sourceOnDemand: false });
  expect(config[source.path + 'sub'].source).toBe('rtsp://admin:private-password@192.168.0.60:554/stream2');
  expect(config[source.path + 'sub'].runOnOnline).toMatch(/-c:v copy .*rtsp:\/\/127\.0\.0\.1:8554\/cam-[a-f0-9]{16}$/);
  expect(config[source.path + 'hd']).toMatchObject({ source: 'publisher', runOnDemandCloseAfter: '15s' });
  expect(config[source.path + 'hd'].runOnDemand).toContain(`/${source.path}raw -map`);
  expect(subStreamPath('/live/stream1')).toBe('/live/stream2');
  expect(subStreamPath('/stream11')).toBeUndefined(); expect(subStreamPath('/h264/main')).toBeUndefined();
  expect(highQualityPath(cameraSources([{ ...camera, streamPath: '/h264/main' }], true)[0])).toBeUndefined();
});
it('patches a running main input that still carries the old always-on encoder', async () => {
  const source = cameraSources([{ ...camera, ipAddress: '192.168.9.104' }], true)[0];
  const config = relayPathConfiguration(source) as Record<string, Record<string, unknown>>;
  const old = { ...config[source.path + 'raw'], runOnOnline: 'ffmpeg old encoder', runOnOnlineRestart: true, runOnDemandStartTimeout: '10s' };
  const fetcher = vi.fn(async (url: any, init?: any) => {
    const name = String(url).split('/').pop()!.split('?')[0];
    if (init?.method === 'PATCH') return new Response(null, { status: 200 });
    return new Response(JSON.stringify(name === source.path + 'raw' ? old : { ...config[name], runOnDemandStartTimeout: config[name].runOnDemandStartTimeout ?? '10s' }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await ensureCameraRelay(source);
    const patched = fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    expect(patched).toHaveLength(1); expect(String(patched[0][0])).toContain(source.path + 'raw');
    expect(JSON.parse(patched[0][1].body).runOnOnline).toBe('');
  } finally { vi.unstubAllGlobals(); }
});
