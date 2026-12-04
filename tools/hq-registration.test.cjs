const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readReleaseCredentials, assertPublicPayload } = require('./hq-registration.cjs');

test('clean release source reads only the explicitly designated credential root', (t) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-hq-source-test-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const origin = path.join(fixture, 'development');
  const clean = path.join(fixture, 'release-source');
  const payload = path.join(fixture, 'payload');
  const document = path.join('docs', 'private', 'installation-key.txt');
  for (const folder of [path.join(origin, 'docs/private'), path.join(origin, 'installer'), clean, payload])
    fs.mkdirSync(folder, { recursive: true });

  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const synthetic = length => Array.from(crypto.randomBytes(length), byte => alphabet[byte & 31]).join('');
  const hq = synthetic(12);
  const key = synthetic(32);
  const hash = value => crypto.createHash('sha256').update(value).digest('hex');
  fs.writeFileSync(path.join(origin, document), key.match(/.{4}/g).join('-') + '\n[본사 엔지니어 가입 코드 — 12자리]\n' + hq + '\n');
  fs.writeFileSync(path.join(origin, 'installer/hq-registration.sha256'), hash(hq));
  fs.writeFileSync(path.join(origin, 'installer/install-key.sha256'), hash(key));

  const credentials = readReleaseCredentials(clean, origin);
  assert.equal(credentials.credentialRoot, origin);
  assert.equal(credentials.keyHash === hash(key), true);
  assert.equal(credentials.hqRegistrationCodeHash === hash(hq), true);
  assert.equal(fs.existsSync(path.join(clean, document)), false);
  assert.throws(() => readReleaseCredentials(origin, clean), { code: 'ENOENT' });
  assert.throws(() => readReleaseCredentials(origin, 'relative'), /HQ_SOURCE_ROOT_MUST_BE_ABSOLUTE/);
  assert.throws(() => readReleaseCredentials(origin, ''), /HQ_SOURCE_ROOT_MUST_BE_ABSOLUTE/);

  const binary = path.join(payload, 'program.bin');
  fs.writeFileSync(binary, 'safe fixture');
  assert.equal(assertPublicPayload(payload, credentials), 1);
  assert.throws(() => assertPublicPayload(payload, credentials, '0'.repeat(64)), /HQ_VERIFIER_MISMATCH/);
  const excluded = path.join(payload, 'INSTALLATION-KEY.TXT');
  fs.writeFileSync(excluded, 'dummy file');
  assert.throws(() => assertPublicPayload(payload, credentials), /PRIVATE_FILE_IN_PAYLOAD/);
  fs.unlinkSync(excluded);
  fs.writeFileSync(binary, Buffer.concat([Buffer.alloc(65530), Buffer.from(key, 'utf16le')]));
  assert.throws(() => assertPublicPayload(payload, credentials), /PLAINTEXT_CREDENTIAL_IN_PAYLOAD/);
  fs.writeFileSync(binary, hq);
  assert.throws(() => assertPublicPayload(payload, credentials), /PLAINTEXT_CREDENTIAL_IN_PAYLOAD/);

  fs.writeFileSync(path.join(origin, 'installer/install-key.sha256'), '0'.repeat(64));
  assert.throws(() => readReleaseCredentials(clean, origin), /KEY_VERIFIER_MISMATCH/);
  fs.writeFileSync(path.join(origin, 'installer/install-key.sha256'), hash(key));
  fs.writeFileSync(path.join(origin, 'installer/hq-registration.sha256'), '0'.repeat(64));
  assert.throws(() => readReleaseCredentials(clean, origin), /HQ_VERIFIER_MISMATCH/);
});
