import { createHash } from 'node:crypto';
import { type CameraSource, type SourceCamera, cameraSources, relayPathConfiguration } from './cameraSources';
const verified = new Map<string, { signature: string; until: number }>();
const pending = new Map<string, Promise<void>>();
let configurationGeneration = 0;
const api = () => `http://127.0.0.1:${process.env.CAMERA_MEDIA_API_PORT || 9997}`;
function normalizedSource(source: unknown) {
  if (typeof source !== 'string' || !source.startsWith('rtsp://')) return source;
  try { return new URL(source).toString(); } catch { return source; }
}
// Only fields this product sets are compared, so an unchanged path keeps its running encoder.
function differs(current: Record<string, unknown>, wanted: Record<string, unknown>) {
  return Object.entries(wanted).some(([key, value]) => key === 'source'
    ? normalizedSource(current.source) !== normalizedSource(value)
    : (current[key] ?? (typeof value === 'string' ? '' : undefined)) !== value);
}
const feeder = (name: string) => /(?:raw|sub)$/.test(name);

// Creation is serialized per physical source. Never start a direct camera fallback.
export async function ensureCameraRelay(source: CameraSource): Promise<void> {
  const configs = relayPathConfiguration(source);
  const signature = createHash('sha256').update(JSON.stringify(configs)).digest('hex');
  const cached = verified.get(source.path);
  if (cached?.signature === signature && cached.until > Date.now()) return;
  const existing = pending.get(source.path);
  if (existing) { await existing; if (verified.get(source.path)?.signature !== signature) return ensureCameraRelay(source); return; }
  const work = (async () => {
    // Insertion order matters: the main input drops its old encoder before the sub stream publishes.
    for (const [name, config] of Object.entries(configs) as [string, Record<string, unknown>][]) {
      const current = await fetch(`${api()}/v3/config/paths/get/${name}`, { signal: AbortSignal.timeout(2000) });
      if (current.status === 404) {
        const created = await fetch(`${api()}/v3/config/paths/add/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config), signal: AbortSignal.timeout(3000) });
        if (!created.ok) throw new Error('CAMERA_RELAY_UNAVAILABLE');
      } else if (!current.ok) throw new Error('CAMERA_RELAY_UNAVAILABLE');
      else if (differs(await current.json() as Record<string, unknown>, config)) {
        const changed = await fetch(`${api()}/v3/config/paths/patch/${name}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config), signal: AbortSignal.timeout(3000) });
        if (!changed.ok) throw new Error('CAMERA_RELAY_UNAVAILABLE');
      }
    }
    verified.set(source.path, { signature, until: Date.now() + 30000 });
  })();
  pending.set(source.path, work);
  try { await work; } finally { if (pending.get(source.path) === work) pending.delete(source.path); }
}

export async function reconcileCameraRelays(cameras: SourceCamera[]) {
  const generation = ++configurationGeneration;
  const sources = cameraSources(cameras);
  await Promise.all(sources.map(ensureCameraRelay));
  if (generation !== configurationGeneration) return;
  const keep = new Set(sources.flatMap(source => Object.keys(relayPathConfiguration(source))));
  const response = await fetch(`${api()}/v3/config/paths/list?itemsPerPage=1000`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error('CAMERA_RELAY_UNAVAILABLE');
  const paths = (await response.json() as { items: { name: string }[] }).items;
  // Only this product's named paths; never touch other manually configured paths.
  const obsolete = paths.filter(item => /^(?:camera60|cam-[a-f0-9]{16})(?:raw|sub|hd)?$/.test(item.name) && !keep.has(item.name));
  for (const item of obsolete.sort((a, b) => Number(feeder(b.name)) - Number(feeder(a.name)))) {
    if (generation !== configurationGeneration) return;
    const removed = await fetch(`${api()}/v3/config/paths/delete/${item.name}`, { method: 'DELETE', signal: AbortSignal.timeout(2000) });
    if (!removed.ok && removed.status !== 404) throw new Error('CAMERA_RELAY_UNAVAILABLE');
    verified.delete(item.name.replace(/(?:raw|sub|hd)$/, ''));
  }
}
