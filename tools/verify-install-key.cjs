// Private developer-side check. Never prints or copies the installation key.
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { verifyInstallKey } = require('../installer/runtime/deployment.cjs');
const root = path.resolve(__dirname, '..');
const privateFile = path.join(root, 'docs/private/installation-key.txt');
const text = fs.readFileSync(privateFile, 'utf8');
const formatted = text.match(/^(?:[A-Z2-9]{4}-){7}[A-Z2-9]{4}$/m)?.[0];
const fingerprint = fs.readFileSync(path.join(root, 'installer/install-key.sha256'), 'utf8').trim();
if (!formatted || !verifyInstallKey(formatted, fingerprint) || verifyInstallKey('WRONG', fingerprint)) throw new Error('KEY_VERIFIER_MISMATCH');
execFileSync('git.exe', ['check-ignore', '--quiet', 'docs/private/installation-key.txt'], { cwd: root, windowsHide: true });
const payload = path.join(root, 'output/installer-build/payload');
const canonical = formatted.replaceAll('-', ''), hq = require('./hq-registration.cjs').readPrivateCode(root), patterns = [Buffer.from(formatted), Buffer.from(canonical), Buffer.from(hq), Buffer.from(hq.match(/.{4}/g).join('-'))];
let scanned = 0;
function inspect(folder) {
  for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, item.name);
    if (item.isDirectory()) { inspect(file); continue; }
    if (item.name === 'installation-key.txt' || item.name === 'initial-registration.txt' || item.name === '.env') throw new Error('PRIVATE_FILE_IN_PAYLOAD');
    const fd = fs.openSync(file, 'r'), chunk = Buffer.alloc(65536); let tail = Buffer.alloc(0), count;
    try { while ((count = fs.readSync(fd, chunk, 0, chunk.length, null))) { const block = Buffer.concat([tail, chunk.subarray(0, count)]); if (patterns.some(pattern => block.includes(pattern))) throw new Error('PLAINTEXT_KEY_IN_PAYLOAD'); tail = block.subarray(Math.max(0, block.length - 64)); } }
    finally { fs.closeSync(fd); } scanned++;
  }
}
inspect(payload);
const version = require('../installer/product.json').version;
if (fs.existsSync(path.join(payload, 'releases', version, 'templates'))) throw new Error('BUNDLED_TEMPLATES_FOUND');
console.log(JSON.stringify({ validKeyAccepted: true, wrongKeyRejected: true, privateFileIgnoredByGit: true, plaintextKeyInPayload: false, bundledTemplates: false, filesScanned: scanned }));
