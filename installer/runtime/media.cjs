const fs = require('node:fs'), path = require('node:path');
const { hash, readJson, writeJson } = require('./deployment.cjs');
const network = require('./network.cjs');
const { relayMode, mode } = require('./connection.cjs');
// Coturn peer range for a private Docker network; anything outside 172.16/12 or 10/8, or wider than /16, stays a single address.
function peerRange(ip, prefix) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) throw new Error('MEDIA_NETWORK_UNAVAILABLE');
  const privateNet = parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
  if (!privateNet || !Number.isInteger(prefix) || prefix < 16 || prefix > 30) return parts.join('.');
  const value = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0, mask = (0xffffffff << (32 - prefix)) >>> 0;
  const text = number => [24, 16, 8, 0].map(shift => (number >>> shift) & 255).join('.');
  return `${text((value & mask) >>> 0)}-${text((value | ~mask) >>> 0)}`;
}
function configuration(cameras, ports, sourceModel) {
  const paths = {}, permissions = [{ action: 'api' }];
  for (const source of sourceModel.cameraSources(cameras, true)) {
    const sourcePaths = sourceModel.relayPathConfiguration(source);
    Object.assign(paths, sourcePaths);
    // Viewers read the default path and, where a sub stream exists, the on-demand high quality path.
    for (const name of [source.path, source.path + 'hd']) if (sourcePaths[name]) permissions.push({ action: 'read', path: name });
  }
  return { logLevel: 'warn', api: true, apiAddress: ':9997', rtsp: true, rtspAddress: ':8554', rtspTransports: ['tcp'], rtmp: false, srt: false, moq: false,
    // Always-on remuxing would hold the on-demand high quality encoder open with no viewers.
    hls: true, hlsAddress: ':8888', hlsAlwaysRemux: false, hlsVariant: 'lowLatency', hlsSegmentDuration: '1s', hlsPartDuration: '200ms',
    webrtc: true, webrtcAddress: ':8889', webrtcLocalUDPAddress: ':' + ports.ice, webrtcLocalTCPAddress: ':' + ports.ice, webrtcIPsFromInterfaces: true, webrtcAdditionalHosts: ['127.0.0.1'],
    authInternalUsers: [{ user: 'any', permissions }, { user: 'any', ips: ['127.0.0.1'], permissions: [{ action: 'read' }, { action: 'publish' }] }], paths };
}
function services(i) {
  const root = path.join(i.data, 'camera').replaceAll('\\', '/'), p = i.settings.ports;
  return {
    media: { image: 'bluenviron/mediamtx:1.21.3-ffmpeg', restart: 'unless-stopped', volumes: [`${root}/mediamtx.json:/mediamtx.yml:ro`], ports: [`127.0.0.1:${p.whep}:8889`, `127.0.0.1:${p.hls}:8888`, `127.0.0.1:${p.rtsp}:8554`, `127.0.0.1:${p.mediaApi}:9997`, `127.0.0.1:${p.ice}:${p.ice}/udp`, `127.0.0.1:${p.ice}:${p.ice}/tcp`] },
    turn: { image: 'coturn/coturn:4.6.3', restart: 'unless-stopped', command: ['-c', '/etc/coturn/turnserver.conf'], volumes: [`${root}/turnserver.conf:/etc/coturn/turnserver.conf:ro`], ports: [`127.0.0.1:${p.turn}:3478/tcp`] }
  };
}
class Media {
  constructor(i, docker) { this.i = i; this.docker = docker; this.signature = ''; }
  async reconcile(cameras) { return network.withLock(this.i, async () => { this.i.settings = readJson(path.join(this.i.data, 'installation.json')); return this.apply(cameras); }); }
  async apply(cameras) {
    const i = this.i, folder = path.join(i.data, 'camera'); fs.mkdirSync(folder, { recursive: true });
    const composeFile = path.join(folder, 'compose.json');
    const call = args => this.docker(['compose', '-p', i.project, '-f', composeFile, ...args]);
    if (!cameras.length) { if (fs.existsSync(composeFile)) await call(['stop']); await network.disableRelay(i); delete i.settings.cameraRelay; writeJson(path.join(i.data, 'installation.json'), i.settings); writeJson(path.join(i.data, 'camera-transport.json'), { mode: 'hls' }); this.signature = ''; return 0; }
    // Use the exact server planner; display aliases/zoom must not restart inputs.
    const sourceModel = require(path.join(i.release, 'server/dist/lib/cameraSources.js'));
    const mediaConfig = configuration(cameras, i.settings.ports, sourceModel);
    const relay = relayMode(i.settings);
    const signature = hash(JSON.stringify([mediaConfig, relay]));
    if (signature !== this.signature) {
      if (relay === 'off' && fs.existsSync(composeFile) && readJson(composeFile).services.turn) await call(['stop', 'turn']);
      writeJson(path.join(folder, 'mediamtx.json'), mediaConfig);
      writeJson(composeFile, { services: { media: services(i).media } });
      await call(['up', '-d', 'media']);
      if (this.signature) await call(['restart', 'media']);
      let turnUrl;
      if (relay !== 'off') {
        const result = await this.docker(['ps', '--filter', `label=com.docker.compose.project=${i.project}`, '--filter', 'label=com.docker.compose.service=media', '--format', '{{.ID}}']);
        const id = result.stdout.trim(); if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error('MEDIA_IDENTITY_INVALID');
        const detail = JSON.parse((await this.docker(['inspect', id])).stdout)[0];
        // Allow the media container's whole private network, not its current address: a recreated network or container gets a new one.
        const attached = Object.values(detail.NetworkSettings.Networks).find(value => value.IPAddress);
        if (!attached) throw new Error('MEDIA_NETWORK_UNAVAILABLE');
        const address = peerRange(attached.IPAddress, attached.IPPrefixLen);

        fs.writeFileSync(path.join(folder, 'turnserver.conf'), ['listening-port=3478', 'listening-ip=0.0.0.0', 'realm=smart-thinking-pro', 'fingerprint', 'use-auth-secret', `static-auth-secret=${i.settings.turnSecret}`, 'no-tls', 'no-dtls', 'no-udp', 'no-tcp-relay', 'no-multicast-peers', 'no-cli', 'min-port=20000', 'max-port=20100', 'total-quota=128', 'user-quota=16', 'max-bps=1000000', 'bps-capacity=50000000', 'denied-peer-ip=0.0.0.0-255.255.255.255', `allowed-peer-ip=${address}`, 'denied-peer-ip=::/0', 'log-file=stdout', 'simple-log'].join('\n'));
        writeJson(composeFile, { services: services(i) }); await call(['up', '-d', 'turn']); await call(['restart', 'turn']);
        i.settings.cameraRelay = await network.enableRelay(i, relay);
        if (!i.settings.connection && i.settings.external) i.settings.external.relayTarget = i.settings.cameraRelay.target;
        writeJson(path.join(i.data, 'installation.json'), i.settings);
        turnUrl = i.settings.cameraRelay.url;
      }
      writeJson(path.join(i.data, 'camera-transport.json'), { mode: mode(i.settings) === 'cloudflare' && relay === 'off' ? 'hls' : 'webrtc', ...(turnUrl ? { turnUrl, turnSecret: i.settings.turnSecret } : {}) });
      this.signature = hash(JSON.stringify([mediaConfig, relay]));
    } else await call(['up', '-d', 'media']);
    return cameras.length;
  }
}
module.exports = { Media, services, configuration };
