const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { preflight, packageRelease } = require('./release-package.cjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-release-'));
  t.after(() => { if (path.basename(root).startsWith('stp-release-')) fs.rmSync(root, { recursive: true, force: true }); });
  const metadata = { version: '2.0.0.9', installerFile: 'SmartThinkingPro-Setup-Test9.exe', containsUncommittedChanges: true };
  fs.writeFileSync(path.join(root, 'STARTUP.md'), '<!-- release-notes:2.0.0.9 -->\n# Changes\nPrevious → improved\n<!-- /release-notes -->');
  const exe = path.join(root, metadata.installerFile); fs.writeFileSync(exe, 'fixture-exe');
  return { root, metadata, exe };
}
test('publishes identical install/update artifacts with notes and optional component hashes', t => {
  const f = fixture(t), payload = path.join(f.root, 'payload'); fs.mkdirSync(payload); fs.writeFileSync(path.join(payload, 'server.js'), 'test');
  const dir = packageRelease({ ...f, payload });
  const info = JSON.parse(fs.readFileSync(path.join(dir, '배포정보.json')));
  assert.equal(info.artifacts.length, 2);
  assert.equal(info.artifacts[0].sha256, info.artifacts[1].sha256);
  for (const artifact of info.artifacts) assert.equal(fs.readFileSync(path.join(dir, artifact.path), 'utf8'), 'fixture-exe');
  assert.match(fs.readFileSync(path.join(dir, '변경내역.md'), 'utf8'), /Previous → improved/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '구성파일.json')))[0].path, 'server.js');
  assert.equal(info.status, '시험용');
});
test('rejects version overwrite and leaves previous release untouched', t => {
  const f = fixture(t), dir = packageRelease(f);
  fs.writeFileSync(f.exe, 'different');
  assert.throws(() => packageRelease(f), /RELEASE_ALREADY_EXISTS/);
  assert.equal(fs.readFileSync(path.join(dir, '설치', f.metadata.installerFile), 'utf8'), 'fixture-exe');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '배포정보.json'))).componentManifest, null);
});
test('requires notes and rejects invalid version paths before publishing', t => {
  const f = fixture(t);
  assert.throws(() => preflight(f.root, '../outside'), /INVALID_RELEASE_VERSION/);
  assert.throws(() => preflight(f.root, '2.0.0.8'), /RELEASE_NOTES_REQUIRED/);
  assert.equal(fs.existsSync(path.join(f.root, 'output')), false);
});
