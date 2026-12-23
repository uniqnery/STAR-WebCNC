const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');

function safeDataDirectory(app, data) {
  const program = path.resolve(app), target = path.resolve(data);
  if (target === path.parse(target).root || target.toLowerCase() === program.toLowerCase() || target.toLowerCase().startsWith(program.toLowerCase() + path.sep) || program.toLowerCase().startsWith(target.toLowerCase() + path.sep)) throw new Error('DATA_DIRECTORY_MUST_BE_SEPARATE');
  if (target.startsWith('\\\\') || /(?:^|[\\/])OneDrive(?:[\\/ -]|$)/i.test(target)) throw new Error('LOCAL_NON_SYNC_DATA_DIRECTORY_REQUIRED');
  return target;
}
function available(port) {
  return new Promise(resolve => {
    const server = net.createServer(); server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
async function selectPorts(start = 17300, count = 4) {
  const ports = [];
  for (let port = start; port < start + 200 && ports.length < count; port++) if (await available(port)) ports.push(port);
  if (ports.length !== count) throw new Error('NO_AVAILABLE_PORTS');
  return Object.fromEntries(['web', 'database', 'redis', 'mqtt', 'whep', 'hls', 'rtsp', 'mediaApi', 'ice', 'turn'].slice(0, count).map((key, index) => [key, ports[index]]));
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2)); fs.renameSync(file + '.tmp', file);
}
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const secret = () => crypto.randomBytes(32).toString('hex');
function normalizeInstallKey(value) {
  const canonical = String(value).replace(/[\s-]/g, '').toUpperCase();
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{32}$/.test(canonical)) throw new Error('INVALID_INSTALLATION_KEY_FORMAT');
  return canonical;
}
function verifyInstallKey(value, fingerprint) {
  try { return /^[a-f0-9]{64}$/.test(fingerprint) && hash(normalizeInstallKey(value)) === fingerprint; } catch { return false; }
}
// Web Push(VAPID) 키: 업체 설치마다 한 번 만들어 installation.json에 보관하고, 업데이트 때는 그대로 쓴다.
// 키가 바뀌면 이미 켜 둔 알림 구독이 모두 끊기므로 있는 키는 절대 다시 만들지 않는다.
function pushKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  return { publicKey, privateKey: jwk.d };
}
function ensurePushKeys(settings) {
  if (typeof settings.push?.publicKey === 'string' && typeof settings.push?.privateKey === 'string'
    && settings.push.publicKey && settings.push.privateKey) return false;
  settings.push = pushKeys();
  return true;
}
function retireAgentAutostartSwitch(settings, data) {
  if (!Object.hasOwn(settings, 'cncEnabled')) return null;
  const backup = path.join(data, 'backups', `agent-autostart-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(backup, { recursive: true });
  fs.copyFileSync(path.join(data, 'installation.json'), path.join(backup, 'installation.json'));
  delete settings.cncEnabled;
  return backup;
}
module.exports = { safeDataDirectory, selectPorts, available, readJson, writeJson, hash, secret, normalizeInstallKey, verifyInstallKey, retireAgentAutostartSwitch, pushKeys, ensurePushKeys };
