// Used by Setup before overwriting any installed files. No database mutation here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const versionPattern = /^\d+\.\d+\.\d+\.\d+$/;
function compareVersions(left, right) {
  if (![left, right].every(value => typeof value === 'string' && versionPattern.test(value))) throw Error('UPDATE_VERSION_INVALID');
  const a = left.split('.').map(Number), b = right.split('.').map(Number);
  for (let index = 0; index < 4; index++) if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  return 0;
}
function inspectFiles(app, entries) {
  if (!Array.isArray(entries)) return { available: false, checked: 0, changed: [] };
  const changed = [];
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('UPDATE_FILE_MANIFEST_INVALID');
    const file = path.resolve(app, entry.path);
    if (!file.startsWith(path.resolve(app) + path.sep)) throw Error('UPDATE_FILE_MANIFEST_INVALID');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || digest(file) !== entry.sha256) changed.push(entry.path);
  }
  return { available: true, checked: entries.length, changed };
}
function updatePlan(app, metadata) {
  const installed = json(path.join(app, 'install.json'));
  const order = compareVersions(installed.version, metadata.version);
  if (order > 0) throw Error('DOWNGRADE_REQUIRES_ROLLBACK');
  if (order < 0 && (!Array.isArray(metadata.supportedUpgradeVersions) || !metadata.supportedUpgradeVersions.includes(installed.version))) throw Error('UPDATE_VERSION_NOT_SUPPORTED');
  if (typeof installed.data !== 'string' || !path.isAbsolute(installed.data)) throw Error('UPDATE_DATA_DIRECTORY_INVALID');
  const data = path.resolve(installed.data), settings = json(path.join(data, 'installation.json'));
  const root = path.resolve(app).toLowerCase(), target = data.toLowerCase();
  if (target === path.parse(data).root.toLowerCase() || target === root || target.startsWith(root + path.sep) || root.startsWith(target + path.sep)) throw Error('UPDATE_DATA_DIRECTORY_INVALID');
  if (settings.product !== 'SmartThinkingPro' || settings.id !== installed.installationId || path.resolve(settings.installDirectory).toLowerCase() !== path.resolve(app).toLowerCase()) throw Error('UPDATE_OWNERSHIP_MISMATCH');
  const stateFile = path.join(data, 'schema.json');
  if (!fs.existsSync(stateFile)) throw Error('UPDATE_SCHEMA_STATE_MISSING');
  const schema = JSON.parse(fs.readFileSync(stateFile, 'utf8')).hash;
  if (!/^[a-f0-9]{64}$/.test(schema)) throw Error('UPDATE_SCHEMA_STATE_INVALID');
  const oldBaseline = path.join(app, 'releases', installed.version, 'schema.sql');
  if (!fs.existsSync(oldBaseline) || digest(oldBaseline) !== schema) throw Error('UPDATE_BASELINE_MISMATCH');
  if (schema === metadata.schemaHash) return { installed, schema, migration: false };
  const migration = metadata.schemaUpdates?.find(item => item.fromVersion === installed.version && item.fromSchemaHash === schema);
  if (!migration) throw Error('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
  return { installed, schema, migration: true };
}
function assess(app, metadata, dataDirectory, requestedMode = 'auto') {
  if (!versionPattern.test(metadata.version) || !/^[a-f0-9]{64}$/.test(metadata.schemaHash)) throw Error('UPDATE_METADATA_INVALID');
  if (!fs.existsSync(path.join(app, 'install.json'))) {
    if (requestedMode === 'repair') throw Error('REPAIR_REQUIRES_SAME_VERSION');
    if (dataDirectory && fs.existsSync(path.join(dataDirectory, 'installation.json'))) {
      const settings = json(path.join(dataDirectory, 'installation.json'));
      if (settings.product !== 'SmartThinkingPro' || path.resolve(settings.installDirectory).toLowerCase() !== path.resolve(app).toLowerCase()) throw Error('UPDATE_OWNERSHIP_MISMATCH');
      const state = path.join(dataDirectory, 'schema.json');
      if (!fs.existsSync(state) || json(state).hash !== metadata.schemaHash) throw Error('PRESERVED_DATABASE_REQUIRES_VERIFIED_REINSTALL');
      return { action: 'reinstall', targetVersion: metadata.version };
    }
    return { action: 'install', targetVersion: metadata.version };
  }
  const plan = updatePlan(app, metadata), data = plan.installed.data;
  if (requestedMode === 'repair' && plan.installed.version !== metadata.version) throw Error('REPAIR_REQUIRES_SAME_VERSION');
  if (dataDirectory && path.resolve(dataDirectory).toLowerCase() !== path.resolve(data).toLowerCase()) throw Error('UPDATE_DATA_DIRECTORY_MISMATCH');
  let action = plan.installed.version === metadata.version ? 'repair' : 'update';
  const installedMetadataFile = path.join(app, 'product.json');
  const installedMetadata = fs.existsSync(installedMetadataFile) ? json(installedMetadataFile) : {};
  const entries = plan.installed.version === metadata.version ? metadata.programFiles : installedMetadata.programFiles;
  const integrity = inspectFiles(app, entries);
  const journal = path.join(data, 'install-operation.json');
  if (fs.existsSync(journal)) {
    const previous = json(journal);
    if (previous.installationId !== plan.installed.installationId) throw Error('UPDATE_JOURNAL_IDENTITY_MISMATCH');
    if (previous.stage !== 'healthy') {
      if (previous.targetVersion !== metadata.version) {
        const untouched = previous.stage === 'preparing' && previous.fromVersion === plan.installed.version &&
          versionPattern.test(previous.targetVersion) && compareVersions(metadata.version, previous.targetVersion) > 0 &&
          !fs.existsSync(path.join(app, 'releases', previous.targetVersion)) && integrity.available &&
          integrity.checked > 0 && integrity.changed.length === 0;
        if (!untouched) throw Error('UPDATE_PREVIOUS_OPERATION_INCOMPLETE');
      }
      action = 'retry';
    }
  }
  return { ...plan, action, targetVersion: metadata.version, integrity };
}
const GiB = 1024 ** 3;

function treeBytes(folder) {
  const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  return stat.isDirectory() ? fs.readdirSync(folder).reduce((size, name) => size + treeBytes(path.join(folder, name)), 0) : 0;
}

function volumeSpace(location) {
  const root = path.parse(path.resolve(location)).root;
  const { bavail, bsize } = fs.statfsSync(root);
  return { root, available: bavail * bsize };
}

function checkDiskSpace(app, data, metadata, options = {}) {
  const { existing = false, probe = volumeSpace, measure = treeBytes, dockerPaths = [] } = options;
  const programBytes = (metadata.programFiles ?? []).reduce((total, file) =>
    total + (Number.isSafeInteger(file.bytes) && file.bytes > 0 ? file.bytes : 0), 0);
  const needs = new Map();
  const add = (location, bytes) => {
    if (!location) return;
    const { root, available } = probe(location);
    const key = root.toLowerCase();
    const drive = needs.get(key) ?? { root, available, required: 2 * GiB };
    drive.required += bytes;
    needs.set(key, drive);
  };
  add(app, programBytes || GiB);
  if (data) {
    const backupBytes = existing
      ? measure(path.join(app, 'runtime')) + measure(path.join(app, 'releases'))
        + ['database', 'templates', 'files', 'network', 'agents'].reduce((sum, name) => sum + measure(path.join(data, name)), 0)
      : 0;
    add(data, backupBytes);
  }
  for (const location of new Set(dockerPaths)) add(location, 0);
  return [...needs.values()];
}

function dockerStoragePaths() {
  const paths = [];
  if (process.env.LOCALAPPDATA) {
    const location = path.join(process.env.LOCALAPPDATA, 'Docker', 'wsl');
    if (fs.existsSync(location)) paths.push(location);
  }
  if (process.env.APPDATA) {
    for (const name of ['settings-store.json', 'settings.json']) {
      try {
        const settings = json(path.join(process.env.APPDATA, 'Docker', name));
        if (typeof settings.diskImageLocation === 'string' && path.isAbsolute(settings.diskImageLocation))
          paths.push(settings.diskImageLocation);
      } catch { /* Docker Desktop may not be installed yet. */ }
    }
  }
  return paths;
}

function verifyDatabase(app, plan) {
  const settings = json(path.join(plan.installed.data, 'installation.json'));
  const server = path.join(app, 'releases', plan.installed.version, 'server');
  const model = path.join(server, 'prisma', 'schema.prisma');
  if (!settings.ports?.database || typeof settings.databasePassword !== 'string') throw Error('UPDATE_DATABASE_CONFIGURATION_INVALID');
  try {
    execFileSync(process.execPath, [path.join(server, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'diff', '--from-schema-datasource', model, '--to-schema-datamodel', model, '--exit-code'], {
      cwd: server, windowsHide: true, stdio: 'pipe', timeout: 60000,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', DATABASE_URL: `postgresql://smartthinkingpro:${encodeURIComponent(settings.databasePassword)}@127.0.0.1:${settings.ports.database}/smartthinkingpro` },
    });
  } catch (error) { throw Error(error.status === 2 ? 'UPDATE_DATABASE_SCHEMA_MISMATCH' : 'UPDATE_DATABASE_CHECK_FAILED'); }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2)); fs.renameSync(file + '.tmp', file);
}
function verifyBackupArchive(installationId, dump) {
  if (!/^[a-f0-9]{16}$/.test(installationId)) throw Error('UPDATE_BACKUP_IDENTITY_INVALID');
  const stat = fs.lstatSync(dump);
  if (!stat.isFile() || stat.size < 100) throw Error('DATABASE_BACKUP_EMPTY');
  const input = fs.openSync(dump, 'r');
  try {
    // Consume the whole stream before decoding. pg_restore --list reads only the archive TOC.
    const script = 'set -eu; f=$(mktemp); trap \'rm -f "$f"\' EXIT; cat > "$f"; pg_restore --file=/dev/null "$f"';
    execFileSync('docker.exe', ['exec', '-i', 'smartthinkingpro-' + installationId + '-database-1', 'sh', '-c', script],
      { stdio: [input, 'ignore', 'pipe'], windowsHide: true, timeout: 600000 });
  } catch {
    throw Error('DATABASE_BACKUP_INVALID');
  } finally { fs.closeSync(input); }
}

function finishLegacyBackup(error, backupRoot, previousFolders, installed, started, validate = verifyBackupArchive) {
  if (error.status !== 1 || !/Smart Thinking Pro: write (?:EOF|EPIPE)\. Check installation logs\./.test(String(error.stderr || ''))) throw error;
  const fresh = fs.readdirSync(backupRoot, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
    !previousFolders.has(entry.name) && /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(entry.name));
  if (fresh.length !== 1) throw Error('UPDATE_LEGACY_BACKUP_NOT_UNIQUE');
  const folder = path.join(backupRoot, fresh[0].name);
  const settings = json(path.join(folder, 'installation.json'));
  const dump = path.join(folder, 'database.dump');
  const complete = path.join(folder, 'complete.json');
  if (settings.id !== installed.installationId || Date.parse(started) > fs.statSync(dump).mtimeMs ||
      fs.existsSync(complete) || !fs.existsSync(path.join(folder, 'schema.json')) ||
      !fs.statSync(path.join(folder, 'templates')).isDirectory() || !fs.statSync(path.join(folder, 'files')).isDirectory())
    throw Error('UPDATE_LEGACY_BACKUP_NOT_VERIFIABLE');
  validate(installed.installationId, dump);
  writeJson(complete, { version: installed.version, at: new Date().toISOString() });
}

function describe(plan) {
  const labels = { install: '신규 설치', reinstall: '보존 데이터 재설치 · 기동 시 DB 확인 필요', update: '기존 데이터 보존 업데이트', repair: '동일 버전 복구 설치', retry: '이전 설치 중단 후 재점검' };
  return `${labels[plan.action]}\n현재 버전: ${plan.installed?.version || '설치 기록 없음'}\n대상 버전: ${plan.targetVersion}\nDB 구조 변환: ${plan.migration ? '검증된 변환 적용 필요' : '없음'}\n프로그램 파일 검사: ${plan.integrity?.available ? `${plan.integrity.checked}개 확인 · 누락/변경 ${plan.integrity.changed.length}개` : '이전 설치의 검증 목록 없음 또는 신규 설치'}\n기존 설치는 백업 및 실제 DB 구조 확인 후 교체합니다.\n완료 여부는 프로그램 기동 후 Health Check로 확인합니다.`;
}
if (require.main === module) {
  const inspect = process.argv[2] === '--inspect';
  const app = path.resolve(process.argv[inspect ? 3 : 2]), metadataFile = process.argv[inspect ? 4 : 3];
  const report = process.argv[inspect ? 5 : 4];
  try {
    const metadata = json(metadataFile), plan = assess(app, metadata, process.argv[inspect ? 6 : 5], process.argv[inspect ? 7 : 6]);
    const drives = checkDiskSpace(app, plan.installed?.data ?? process.argv[inspect ? 6 : 5], metadata,
      { existing: Boolean(plan.installed), dockerPaths: [...dockerStoragePaths(), tmpdir()] });
    const insufficient = drives.filter(drive => drive.available < drive.required);
    if (insufficient.length) {
      const detail = insufficient.map(drive =>
        `${drive.root} 여유 ${(drive.available / GiB).toFixed(2)} GiB / 필요 ${(drive.required / GiB).toFixed(2)} GiB`).join('\n');
      if (report) fs.writeFileSync(report, '\uFEFF' + '저장 공간이 부족해 설치를 중단했습니다.\n' + detail, 'utf8');
      console.error('UPDATE_DISK_SPACE_LOW');
      process.exit(1);
    }
    if (report) fs.writeFileSync(report, '\uFEFF' + describe(plan), 'utf8');
    if (inspect || !plan.installed) process.exit(0);
    verifyDatabase(app, plan);
    const journal = path.join(plan.installed.data, 'install-operation.json');
    const backupRoot = path.join(plan.installed.data, 'backups');
    const previousFolders = new Set(fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot) : []);
    const started = new Date().toISOString();
    writeJson(journal, { installationId: plan.installed.installationId, fromVersion: plan.installed.version, targetVersion: metadata.version, stage: 'preparing', at: started });
    try {
      execFileSync(path.join(app, 'runtime/node.exe'), [path.join(app, 'runtime/manage.cjs'), 'prepare', metadata.version, plan.schema],
        { cwd: app, windowsHide: true, stdio: 'pipe', timeout: 900000 });
    } catch (error) {
      finishLegacyBackup(error, backupRoot, previousFolders, plan.installed, started);
      console.log('Legacy backup was independently verified before file replacement.');
    }
    // Older managers already create a validated data backup; the new manager also includes program files.
    const folders = fs.readdirSync(path.join(plan.installed.data, 'backups')).sort().reverse();
    const folder = folders.find(name => {
      const marker = path.join(plan.installed.data, 'backups', name, 'complete.json');
      return fs.existsSync(marker) && json(marker).version === plan.installed.version && Date.parse(json(marker).at) >= Date.parse(json(journal).at);
    });
    if (!folder) throw Error('UPDATE_COMPLETE_BACKUP_NOT_FOUND');
    const backup = path.join(plan.installed.data, 'backups', folder);
    const program = path.join(backup, 'program');
    fs.mkdirSync(program, { recursive: true });
    const files = [];
    function copy(source, destination) {
      const stat = fs.lstatSync(source);
      if (stat.isSymbolicLink()) throw Error('UPDATE_PROGRAM_LINK_REQUIRES_REVIEW');
      if (stat.isDirectory()) { fs.mkdirSync(destination, { recursive: true }); for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(destination, name)); }
      else { fs.copyFileSync(source, destination); const sha256 = digest(source); if (digest(destination) !== sha256) throw Error('UPDATE_PROGRAM_BACKUP_MISMATCH'); files.push({ path: path.relative(program, destination), sha256 }); }
    }
    for (const name of ['runtime', 'product.json', 'install.json', 'cloudflare-runtime.json']) if (fs.existsSync(path.join(app, name))) copy(path.join(app, name), path.join(program, name));
    copy(path.join(app, 'releases', plan.installed.version), path.join(program, 'releases', plan.installed.version));
    writeJson(path.join(backup, 'program-files.json'), files);
    writeJson(path.join(backup, 'auto-update.json'), {
      installationId: plan.installed.installationId, at: new Date().toISOString(),
    });
    writeJson(journal, { ...json(journal), stage: 'prepared', backup, programBackup: program });
    console.log('Update preflight and pre-update backup completed.');
  } catch (error) {
    const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'UPDATE_INSPECTION_FAILED';
    if (report) fs.writeFileSync(report, '\uFEFF' + `설치를 중단했습니다.\n진단 코드: ${code}\nDB 또는 설치 기록을 임의로 초기화하지 마세요.\nDocker 실행 상태와 설치 로그를 확인하고 본사에 진단 코드를 전달하세요.`, 'utf8');
    console.error(code); process.exitCode = 1;
  }
}
module.exports = { checkDiskSpace, updatePlan, assess, compareVersions, verifyDatabase, describe, inspectFiles, verifyBackupArchive, finishLegacyBackup };
