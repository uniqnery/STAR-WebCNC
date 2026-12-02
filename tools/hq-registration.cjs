// HQ-only build/test helper. Never print the returned credential or distribute this file.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
function readPrivateCode(root, expectedHash) {
  const text = fs.readFileSync(path.join(root, 'docs/private/installation-key.txt'), 'utf8');
  const heading = '[본사 엔지니어 가입 코드 — 12자리]';
  if (!text.includes(heading)) throw new Error('PRIVATE_HQ_CODE_MISSING');
  const code = text.slice(text.indexOf(heading) + heading.length).match(/^\s*([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12})\s*$/m)?.[1];
  if (!code) throw new Error('PRIVATE_HQ_CODE_FORMAT');
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  if (expectedHash !== undefined && hash !== expectedHash) throw new Error('HQ_VERIFIER_MISMATCH');
  return code;
}
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const code = readPrivateCode(root);
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  const file = path.join(root, 'installer/hq-registration.sha256');
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim() !== hash) throw new Error('HQ_VERIFIER_CHANGE_REQUIRES_EXPLICIT_ROTATION');
  fs.writeFileSync(file, hash + '\n');
  console.log('HQ verifier prepared; private credential unchanged (12 characters, no hyphens).');
}
function assertPublicPayload(root, folder, expectedHash) {
  const code = readPrivateCode(root, expectedHash);
  const patterns = [Buffer.from(code), Buffer.from(code.match(/.{4}/g).join('-'))];
  function inspect(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) { inspect(file); continue; }
      if (item.name === 'installation-key.txt' || item.name === '.env') throw new Error('PRIVATE_FILE_IN_PAYLOAD');
      const fd = fs.openSync(file, 'r'), chunk = Buffer.alloc(65536); let tail = Buffer.alloc(0), count;
      try { while ((count = fs.readSync(fd, chunk, 0, chunk.length, null))) {
        const block = Buffer.concat([tail, chunk.subarray(0, count)]);
        if (patterns.some(pattern => block.includes(pattern))) throw new Error('PLAINTEXT_HQ_CODE_IN_PAYLOAD');
        tail = block.subarray(Math.max(0, block.length - 32));
      } } finally { fs.closeSync(fd); }
    }
  }
  inspect(folder);
}
module.exports = { readPrivateCode, assertPublicPayload };
