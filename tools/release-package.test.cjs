const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { preflight, packageRelease, consolidateRelease } = require('./release-package.cjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-release-'));
  t.after(() => { if (path.basename(root).startsWith('stp-release-')) fs.rmSync(root, { recursive: true, force: true }); });
  const metadata = { version: '2.0.0.9', installerFile: 'SmartThinkingPro-Setup-Test9.exe', containsUncommittedChanges: true };
  fs.writeFileSync(path.join(root, 'STARTUP.md'), '<!-- release-notes:2.0.0.9 -->\n# Changes\nPrevious → improved\n<!-- /release-notes -->');
  const exe = path.join(root, metadata.installerFile); fs.writeFileSync(exe, 'fixture-exe');
  return { root, metadata, exe };
}
test('publishes one unified artifact with notes and optional component hashes', t => {
  const f = fixture(t), payload = path.join(f.root, 'payload'); fs.mkdirSync(payload); fs.writeFileSync(path.join(payload, 'server.js'), 'test');
  const dir = packageRelease({ ...f, payload });
  const info = JSON.parse(fs.readFileSync(path.join(dir, '배포정보.json')));
  assert.equal(info.artifacts.length, 1);
  assert.equal(info.artifacts[0].path, 'SmartThinkingPro-2.0.0.9.exe');
  assert.equal(info.installerFile, info.artifacts[0].path);
  assert.equal(info.embeddedInstallerFile, f.metadata.installerFile);
  assert.equal(fs.existsSync(path.join(dir, '설치')), false);
  assert.equal(fs.existsSync(path.join(dir, '업데이트')), false);
  for (const artifact of info.artifacts) assert.equal(fs.readFileSync(path.join(dir, artifact.path), 'utf8'), 'fixture-exe');
  assert.match(fs.readFileSync(path.join(dir, '변경내역.md'), 'utf8'), /Previous → improved/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '구성파일.json')))[0].path, 'server.js');
  assert.equal(info.status, '시험용');
});
test('rejects version overwrite and leaves previous release untouched', t => {
  const f = fixture(t), dir = packageRelease(f);
  fs.writeFileSync(f.exe, 'different');
  assert.throws(() => packageRelease(f), /RELEASE_ALREADY_EXISTS/);
  assert.equal(fs.readFileSync(path.join(dir, 'SmartThinkingPro-2.0.0.9.exe'), 'utf8'), 'fixture-exe');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '배포정보.json'))).componentManifest, null);
});
function dualFixture(t) {
  const f = fixture(t), dir = path.join(f.root, 'output/releases', f.metadata.version);
  const artifacts = ['설치/old-setup.exe', '업데이트/old-update.exe'].map(name => {
    const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(f.exe, file);
    return { path: name, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
  });
  fs.writeFileSync(path.join(dir, '배포정보.json'), JSON.stringify({ ...f.metadata, artifacts }));
  fs.writeFileSync(path.join(dir, '검증결과.json'), JSON.stringify({ sourceCommit: 'original', installerAndUpdaterIdentical: true, artifacts }));
  return { ...f, dir, artifacts };
}
test('consolidates identical historical artifacts without changing bytes and preserves a full archive', t => {
  const f = dualFixture(t), dir = consolidateRelease(f.root, f.metadata.version);
  assert.equal(dir, f.dir);
  const info = JSON.parse(fs.readFileSync(path.join(dir, '배포정보.json')));
  assert.equal(info.artifacts.length, 1);
  assert.equal(info.artifacts[0].sha256, f.artifacts[0].sha256);
  const archive = path.join(f.root, info.distributionLayoutChange.archive);
  assert.equal(fs.readFileSync(path.join(archive, f.artifacts[1].path), 'utf8'), 'fixture-exe');
  assert.equal(fs.existsSync(path.join(dir, '설치')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '검증결과.json'))).sourceCommit, 'original');
  assert.equal(consolidateRelease(f.root, f.metadata.version), dir);
});
test('refuses different binaries or a damaged artifact before moving the original release', t => {
  const f = dualFixture(t);
  fs.writeFileSync(path.join(f.dir, f.artifacts[1].path), 'damaged');
  assert.throws(() => consolidateRelease(f.root, f.metadata.version), /CHECKSUM_MISMATCH/);
  assert.equal(fs.existsSync(path.join(f.dir, f.artifacts[0].path)), true);
  f.artifacts[1].sha256 = crypto.createHash('sha256').update('damaged').digest('hex');
  fs.writeFileSync(path.join(f.dir, '배포정보.json'), JSON.stringify({ ...f.metadata, artifacts: f.artifacts }));
  assert.throws(() => consolidateRelease(f.root, f.metadata.version), /CONTENTS_DIFFER/);
  assert.equal(fs.existsSync(path.join(f.root, 'output/release-archives')), false);
});
test('requires notes and rejects invalid version paths before publishing', t => {
  const f = fixture(t);
  assert.throws(() => preflight(f.root, '../outside'), /INVALID_RELEASE_VERSION/);
  assert.throws(() => preflight(f.root, '2.0.0.8'), /RELEASE_NOTES_REQUIRED/);
  assert.equal(fs.existsSync(path.join(f.root, 'output')), false);
});
