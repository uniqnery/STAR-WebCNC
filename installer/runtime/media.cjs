const fs = require('node:fs'), path = require('node:path');
const { hash, readJson, writeJson } = require('./deployment.cjs');
const network = require('./network.cjs');
function configuration(cameras, ports, sourceModel) {
  const paths = {}, permissions = [{ action: 'api' }];
  for (const source of sourceModel.cameraSources(cameras, true)) {
    Object.assign(paths, sourceModel.relayPathConfiguration(source));
    permissions.push({ action: 'read', path: source.path });
  }
  return { logLevel: 'warn', api: true, apiAddress: ':9997', rtsp: true, rtspAddress: ':8554', rtspTransports: ['tcp'], rtmp: false, srt: false, moq: false,
    hls: true, hlsAddress: ':8888', hlsAlwaysRemux: true, hlsVariant: 'lowLatency', hlsSegmentDuration: '1s', hlsPartDuration: '200ms',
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
    if (!cameras.length) { if (fs.existsSync(composeFile)) await call(['stop']); this.signature = ''; return 0; }
    // Use the exact server planner; display aliases/zoom must not restart inputs.
    const sourceModel = require(path.join(i.release, 'server/dist/lib/cameraSources.js'));
    const mediaConfig = configuration(cameras, i.settings.ports, sourceModel);
    const signature = hash(JSON.stringify([mediaConfig, i.settings.external]));
    if (signature !== this.signature) {
      if (!i.settings.external?.enabled && fs.existsSync(composeFile) && readJson(composeFile).services.turn) await call(['stop', 'turn']);
      writeJson(path.join(folder, 'mediamtx.json'), mediaConfig);
      writeJson(composeFile, { services: { media: services(i).media } });
      await call(['up', '-d', 'media']);
      if (this.signature) await call(['restart', 'media']);
      let turnUrl;
      if (i.settings.external?.enabled) {
        const result = await this.docker(['ps', '--filter', `label=com.docker.compose.project=${i.project}`, '--filter', 'label=com.docker.compose.service=media', '--format', '{{.ID}}']);
        const id = result.stdout.trim(); if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error('MEDIA_IDENTITY_INVALID');
        const detail = JSON.parse((await this.docker(['inspect', id])).stdout)[0];
        const address = Object.values(detail.NetworkSettings.Networks).map(value => value.IPAddress).find(Boolean);
        if (!address) throw new Error('MEDIA_NETWORK_UNAVAILABLE');
        const state = await network.inspect(), target = `127.0.0.1:${i.settings.ports.turn}`;
        if (network.relayState(state.config, target) === 'foreign') throw new Error('CAMERA_RELAY_PORT_BELONGS_TO_ANOTHER_SERVICE');
        fs.writeFileSync(path.join(folder, 'turnserver.conf'), ['listening-port=3478', 'listening-ip=0.0.0.0', 'realm=smart-thinking-pro', 'fingerprint', 'use-auth-secret', `static-auth-secret=${i.settings.turnSecret}`, 'no-tls', 'no-dtls', 'no-udp', 'no-tcp-relay', 'no-multicast-peers', 'no-cli', 'min-port=20000', 'max-port=20100', 'total-quota=128', 'user-quota=16', 'max-bps=1000000', 'bps-capacity=50000000', 'denied-peer-ip=0.0.0.0-255.255.255.255', `allowed-peer-ip=${address}`, 'denied-peer-ip=::/0', 'log-file=stdout', 'simple-log'].join('\n'));
        writeJson(composeFile, { services: services(i) }); await call(['up', '-d', 'turn']); await call(['restart', 'turn']);
        i.settings.external.relayTarget = target;
        writeJson(path.join(i.data, 'installation.json'), i.settings);
        await network.command(['funnel', '--bg', '--yes', '--tls-terminated-tcp=10000', `tcp://${target}`]);
        turnUrl = `turns:${state.dns}:10000?transport=tcp`;
      }
      writeJson(path.join(i.data, 'camera-transport.json'), { mode: 'webrtc', ...(turnUrl ? { turnUrl, turnSecret: i.settings.turnSecret } : {}) });
      this.signature = hash(JSON.stringify([mediaConfig, i.settings.external]));
    } else await call(['up', '-d', 'media']);
    return cameras.length;
  }
}
module.exports = { Media, services, configuration };
