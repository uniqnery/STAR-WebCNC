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
const unifiedFilename = version => `SmartThinkingPro-${version}.exe`;
function packageRelease({ root, metadata, exe, payload }) {
  const destination = preflight(root, metadata.version);
  if (path.basename(exe) !== metadata.installerFile || !fs.statSync(exe).isFile()) throw new Error('INSTALLER_MISMATCH');
  const notes = notesFor(root, metadata.version), digest = hash(exe);
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, `.preparing-${metadata.version}-`));
  // A failed preparation remains visibly separate; completed version folders are never overwritten.
  const filename = unifiedFilename(metadata.version);
  fs.copyFileSync(exe, path.join(staging, filename), fs.constants.COPYFILE_EXCL);
  if (hash(path.join(staging, filename)) !== digest) throw new Error('ARTIFACT_COPY_MISMATCH');
  fs.writeFileSync(path.join(staging, `${filename}.sha256`), `${digest}  ${filename}\n`);
  const artifacts = [{ path: filename, sha256: digest }];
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
    ...metadata, installerFile: filename,
    ...(metadata.installerFile !== filename ? { embeddedInstallerFile: metadata.installerFile } : {}),
    packagedAt: new Date().toISOString(),
    status: metadata.containsUncommittedChanges || metadata.channel === 'installation-test' ? '시험용' : '검증 결과 확인 필요',
    artifactMode: '단일 통합 EXE: 신규 설치/기존 설치 업데이트·복구',
    updateValidation: '변경내역.md의 지원 이전 버전 및 검증 범위를 확인할 것',
    releaseNotes: '변경내역.md', componentManifest: payload ? '구성파일.json' : null, artifacts,
  }, null, 2));
  fs.renameSync(staging, destination);
  return destination;
}
function consolidateRelease(root, version) {
  const destination = path.resolve(releaseDirectory(root, version));
  const info = JSON.parse(fs.readFileSync(path.join(destination, '배포정보.json'), 'utf8'));
  if (info.version !== version || !Array.isArray(info.artifacts) || !info.artifacts.length) throw Error('RELEASE_METADATA_INVALID');
  const filename = unifiedFilename(version), sources = info.artifacts.map(artifact => {
    const file = path.resolve(destination, artifact.path);
    if (!file.startsWith(destination + path.sep) || hash(file) !== artifact.sha256) throw Error('EXISTING_INSTALLER_CHECKSUM_MISMATCH');
    return file;
  });
  const digest = hash(sources[0]);
  if (sources.some(file => hash(file) !== digest)) throw Error('INSTALL_UPDATE_CONTENTS_DIFFER');
  if (sources.length === 1 && info.artifacts[0].path === filename) return destination;
  const archive = path.resolve(root, 'output', 'release-archives', `${version}-dual-layout`);
  const output = path.resolve(root, 'output') + path.sep;
  if (![destination, archive].every(folder => folder.startsWith(output))) throw Error('RELEASE_PATH_OUTSIDE_OUTPUT');
  if (fs.existsSync(archive)) throw Error('RELEASE_ARCHIVE_ALREADY_EXISTS');
  const staging = fs.mkdtempSync(path.join(path.dirname(destination), `.unifying-${version}-`));
  for (const entry of fs.readdirSync(destination, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('RELEASE_LINK_NOT_ALLOWED');
    if (entry.isFile() && !/\.exe(?:\.sha256)?$/i.test(entry.name)) fs.copyFileSync(path.join(destination, entry.name), path.join(staging, entry.name));
  }
  fs.copyFileSync(sources[0], path.join(staging, filename), fs.constants.COPYFILE_EXCL);
  if (hash(path.join(staging, filename)) !== digest) throw Error('ARTIFACT_COPY_MISMATCH');
  const artifacts = [{ path: filename, sha256: digest }];
  fs.writeFileSync(path.join(staging, filename + '.sha256'), `${digest}  ${filename}\n`);
  const layout = { changedAt: new Date().toISOString(), binaryUnchanged: true, archive: path.relative(root, archive).replaceAll('\\', '/'), originalArtifacts: info.artifacts };
  const notesFile = path.join(staging, '변경내역.md');
  if (fs.existsSync(notesFile)) fs.appendFileSync(notesFile, `\n배포 형식 정리: ${filename} 한 개로 신규 설치·업데이트·복구를 제공합니다. EXE 본문과 기존 검증 범위는 그대로이며 원본 배포 폴더는 ${layout.archive}에 보존했습니다.\n`);
  fs.writeFileSync(path.join(staging, '배포정보.json'), JSON.stringify({ ...info, installerFile: filename, embeddedInstallerFile: info.embeddedInstallerFile || info.installerFile, artifacts, artifactMode: '단일 통합 EXE: 신규 설치/기존 설치 업데이트·복구', distributionLayoutChange: layout }, null, 2));
  const resultFile = path.join(staging, '검증결과.json');
  if (fs.existsSync(resultFile)) {
    const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    delete result.installerAndUpdaterIdentical;
    fs.writeFileSync(resultFile, JSON.stringify({ ...result, artifacts: artifacts.map(artifact => ({ ...artifact, bytes: fs.statSync(sources[0]).size })), distributionMode: 'single-unified-exe', distributionLayoutChange: layout }, null, 2));
  }
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  // Both absolute targets have been checked inside output. Preserve the complete original release.
  fs.renameSync(destination, archive);
  try { fs.renameSync(staging, destination); }
  catch (error) { if (!fs.existsSync(destination)) fs.renameSync(archive, destination); throw error; }
  return destination;
}
module.exports = { releaseDirectory, notesFor, preflight, packageRelease, consolidateRelease };
if (require.main === module) {
  try {
    if (process.argv[2] === '--consolidate') {
      console.log(consolidateRelease(path.resolve(__dirname, '..'), process.argv[3]));
      process.exit(0);
    }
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
