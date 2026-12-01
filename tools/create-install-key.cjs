// One-time HQ key creation. Outputs paths only, never the key.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const file = path.join(root, 'docs/private/installation-key.txt');
const fingerprint = path.join(root, 'installer/install-key.sha256');
if (fs.existsSync(file) || fs.existsSync(fingerprint)) throw new Error('Installation key already exists. Rotation must be explicit.');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const canonical = [...crypto.randomBytes(32)].map(byte => alphabet[byte & 31]).join('');
const formatted = canonical.match(/.{4}/g).join('-');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, '\uFEFFSmart Thinking Pro 설치 인증 키 (본사 개발용 / 비공개)\n\n' + formatted + '\n\n설치 파일과 별도로 관리·전달하세요. Git 및 배포 패키지에 포함하지 않습니다.\n키 변경 시 기존 설치본과의 호환성을 먼저 확인하세요.\n', { flag: 'wx', mode: 0o600 });
fs.writeFileSync(fingerprint, crypto.createHash('sha256').update(canonical, 'ascii').digest('hex') + '\n', { flag: 'wx' });
console.log('Saved private key: docs/private/installation-key.txt; installer receives SHA256 only.');
