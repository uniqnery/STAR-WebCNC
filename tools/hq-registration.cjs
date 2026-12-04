// HQ-only build/test helper. Never print the returned credential or distribute this file.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
function resolveCredentialRoot(sourceRoot, configuredRoot = process.env.STP_HQ_SOURCE_ROOT) {
  if (configuredRoot === undefined) return sourceRoot;
  if (!path.isAbsolute(configuredRoot)) throw new Error('HQ_SOURCE_ROOT_MUST_BE_ABSOLUTE');
  return path.normalize(configuredRoot);
}

function readReleaseCredentials(sourceRoot, configuredRoot) {
  const credentialRoot = resolveCredentialRoot(sourceRoot, configuredRoot);
  const readVerifier = (name) => {
    const hash = fs.readFileSync(path.join(credentialRoot, 'installer', name), 'utf8').trim();
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('HQ_RELEASE_VERIFIER_INVALID: ' + name);
    return hash;
  };
  const hqRegistrationCodeHash = readVerifier('hq-registration.sha256');
  const keyHash = readVerifier('install-key.sha256');
  const code = readPrivateCode(credentialRoot, hqRegistrationCodeHash);
  const text = fs.readFileSync(path.join(credentialRoot, 'docs/private/installation-key.txt'), 'utf8');
  const formattedKey = text.match(/^(?:[A-Z2-9]{4}-){7}[A-Z2-9]{4}$/m)?.[0];
  const key = formattedKey?.replaceAll('-', '');
  if (!key || crypto.createHash('sha256').update(key, 'ascii').digest('hex') !== keyHash)
    throw new Error('KEY_VERIFIER_MISMATCH');
  return { credentialRoot, hqRegistrationCodeHash, keyHash, code, key, formattedKey };
}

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
function assertPublicPayload(folder, credentials, expectedHash = credentials.hqRegistrationCodeHash) {
  if (expectedHash !== credentials.hqRegistrationCodeHash) throw new Error('HQ_VERIFIER_MISMATCH');
  const patterns = [credentials.code, credentials.code.match(/.{4}/g).join('-'), credentials.key, credentials.formattedKey]
    .flatMap(value => [Buffer.from(value), Buffer.from(value, 'utf16le')]);
  const retainedBytes = Math.max(...patterns.map(pattern => pattern.length)) - 1;
  let scanned = 0;
  function inspect(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (/^(installation-key\.txt|initial-registration\.txt|\.env)$/i.test(item.name)) throw new Error('PRIVATE_FILE_IN_PAYLOAD');
      if (item.isSymbolicLink()) throw new Error('PAYLOAD_LINK_NOT_ALLOWED');
      if (item.isDirectory()) { inspect(file); continue; }
      const fd = fs.openSync(file, 'r'), chunk = Buffer.alloc(65536); let tail = Buffer.alloc(0), count;
      try {
        while ((count = fs.readSync(fd, chunk, 0, chunk.length, null))) {
          const block = Buffer.concat([tail, chunk.subarray(0, count)]);
          if (patterns.some(pattern => block.includes(pattern))) throw new Error('PLAINTEXT_CREDENTIAL_IN_PAYLOAD');
          tail = block.subarray(Math.max(0, block.length - retainedBytes));
        }
      } finally { fs.closeSync(fd); }
      scanned++;
    }
  }
  inspect(folder);
  return scanned;
}

module.exports = { readPrivateCode, readReleaseCredentials, assertPublicPayload };
