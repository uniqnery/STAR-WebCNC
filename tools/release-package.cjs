const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function releaseDirectory(root, version) {
  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error('INVALID_RELEASE_VERSION');
  return path.join(root, 'output', 'releases', version);
}
function notesFor(root, version) {
  const text = fs.readFileSync(path.join(root, 'STARTUP.md'), 'utf8');
  const start = `<!-- release-notes:${version} -->`, end = '<!-- /release-notes -->';
  const at = text.indexOf(start), until = text.indexOf(end, at + start.length);
  if (at < 0 || until < 0 || text.indexOf(start, at + start.length) >= 0) throw new Error('RELEASE_NOTES_REQUIRED');
  const notes = text.slice(at + start.length, until).trim();
  if (!notes) throw new Error('RELEASE_NOTES_REQUIRED');
  return notes;
}
function preflight(root, version) {
  const destination = releaseDirectory(root, version);
  if (fs.existsSync(destination)) throw new Error(`RELEASE_ALREADY_EXISTS: ${destination}; use a new version`);
  notesFor(root, version);
  return destination;
}
function packageRelease({ root, metadata, exe, payload }) {
  const destination = preflight(root, metadata.version);
  if (path.basename(exe) !== metadata.installerFile || !fs.statSync(exe).isFile()) throw new Error('INSTALLER_MISMATCH');
  const notes = notesFor(root, metadata.version), digest = hash(exe);
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, `.preparing-${metadata.version}-`));
  // A failed preparation remains visibly separate; completed version folders are never overwritten.
  const artifacts = [];
  for (const [folder, filename] of [['설치', metadata.installerFile], ['업데이트', metadata.installerFile.replace('-Setup-', '-Update-')]]) {
    const directory = path.join(staging, folder);
    fs.mkdirSync(directory);
    fs.copyFileSync(exe, path.join(directory, filename), fs.constants.COPYFILE_EXCL);
    if (hash(path.join(directory, filename)) !== digest) throw new Error('ARTIFACT_COPY_MISMATCH');
    fs.writeFileSync(path.join(directory, `${filename}.sha256`), `${digest}  ${filename}\n`);
    artifacts.push({ path: `${folder}/${filename}`, sha256: digest });
  }
  const files = [];
  if (payload) {
    function visit(directory) {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
        const file = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) throw new Error('PAYLOAD_LINK_NOT_ALLOWED');
        if (entry.isDirectory()) visit(file);
        else files.push({ path: path.relative(payload, file).replaceAll('\\', '/'), sha256: hash(file) });
      }
    }
    visit(payload);
    fs.writeFileSync(path.join(staging, '구성파일.json'), JSON.stringify(files, null, 2));
  }
  fs.writeFileSync(path.join(staging, '변경내역.md'), `${notes}\n`);
  fs.writeFileSync(path.join(staging, '배포정보.json'), JSON.stringify({
    ...metadata, packagedAt: new Date().toISOString(),
    status: metadata.containsUncommittedChanges || metadata.channel === 'installation-test' ? '시험용' : '검증 결과 확인 필요',
    artifactMode: '동일 통합 EXE: 신규 설치/기존 설치 업데이트·복구',
    updateValidation: '변경내역.md의 지원 이전 버전 및 검증 범위를 확인할 것',
    releaseNotes: '변경내역.md', componentManifest: payload ? '구성파일.json' : null, artifacts,
  }, null, 2));
  fs.renameSync(staging, destination);
  return destination;
}
module.exports = { releaseDirectory, notesFor, preflight, packageRelease };
if (require.main === module) {
  try {
    if (process.argv[2] !== '--archive-existing') throw new Error('Use --archive-existing to preserve the previously built installer');
    const root = path.resolve(__dirname, '..');
    const metadata = JSON.parse(fs.readFileSync(path.join(root, 'output/installers/release.json'), 'utf8'));
    const exe = path.join(root, 'output/installers', metadata.installerFile);
    const expected = fs.readFileSync(exe + '.sha256', 'utf8').trim().split(/\s+/)[0];
    if (hash(exe) !== expected) throw new Error('EXISTING_INSTALLER_CHECKSUM_MISMATCH');
    // Do not claim today's working payload is the exact content of a historical EXE.
    console.log(packageRelease({ root, metadata, exe }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
