const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), baseline = path.join(root, 'output/installer-build/payload');
const name = 'Test3-startup-repair-' + new Date().toISOString().replace(/[:.]/g, '-');
const output = path.join(root, 'output/repairs', name), stage = path.join(root, 'output/repair-build-only', name);
const payload = path.join(output, 'payload'), serverName = 'releases/2.0.0.3/server';
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync(stage, { recursive: true });
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: 'stp-web-push-repair', version: '1.0.0', private: true, dependencies: { 'web-push': '3.6.7' } }, null, 2));
const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
execFileSync(process.execPath, [npm, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, windowsHide: true, stdio: 'inherit', timeout: 180000 });
const moduleRoot = path.join(payload, 'server/node_modules/web-push');
fs.mkdirSync(path.dirname(moduleRoot), { recursive: true });
fs.cpSync(path.join(stage, 'node_modules/web-push'), moduleRoot, { recursive: true });
for (const entry of fs.readdirSync(path.join(stage, 'node_modules'))) {
  if (entry.startsWith('.') || entry === 'web-push') continue;
  const destination = path.join(moduleRoot, 'node_modules', entry);
  if (!fs.existsSync(destination)) fs.cpSync(path.join(stage, 'node_modules', entry), destination, { recursive: true });
}
const original = path.join(baseline, serverName);
const manifest = JSON.parse(fs.readFileSync(path.join(original, 'package.json'))), lock = JSON.parse(fs.readFileSync(path.join(original, 'package-lock.json')));
manifest.dependencies['web-push'] = '3.6.7'; lock.packages[''].dependencies['web-push'] = '3.6.7';
const installedLock = JSON.parse(fs.readFileSync(path.join(stage, 'package-lock.json')));
// Keep the dependency closure private to web-push; do not replace shared modules.
for (const [key, value] of Object.entries(installedLock.packages).filter(([key]) => key === 'node_modules/web-push' || key.startsWith('node_modules/web-push/'))) lock.packages[key] = value;
for (const [key, value] of Object.entries(installedLock.packages).filter(([key]) => key && key !== 'node_modules/web-push' && !key.startsWith('node_modules/web-push/'))) {
  const nested = 'node_modules/web-push/' + key;
  lock.packages[nested] ||= value;
}
fs.writeFileSync(path.join(payload, 'server/package.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(payload, 'server/package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
const runtime = ['manage.cjs', 'bounded-log.cjs', 'backup-retention.cjs', 'api-host.cjs', 'dependencies.cjs', 'startup-state.cjs', 'launcher.cjs', 'startup-error.vbs', 'launch.vbs'];
fs.mkdirSync(path.join(payload, 'runtime'), { recursive: true });
for (const file of runtime) fs.copyFileSync(path.join(root, 'installer/runtime', file), path.join(payload, 'runtime', file));
fs.mkdirSync(path.join(output, 'support'), { recursive: true });
for (const file of ['repair.cjs', 'dependencies.cjs']) fs.copyFileSync(path.join(root, 'installer/runtime', file), path.join(output, 'support', file));
fs.writeFileSync(path.join(output, 'support/execute.cjs'), fs.readFileSync(path.join(root, 'tools/repair-installed-test3.cjs'), 'utf8').replace("require('../installer/runtime/repair.cjs')", "require('./repair.cjs')"));
const expected = {};
for (const file of ['server/package.json', 'server/package-lock.json', ...runtime.map(file => 'runtime/' + file)]) {
  const old = file.startsWith('server/') ? path.join(original, file.slice(7)) : path.join(baseline, file);
  expected[file] = fs.existsSync(old) ? hash(old) : null;
}
const files = [];
function walk(directory) { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
  const file = path.join(directory, entry.name);
  if (entry.isSymbolicLink()) throw Error('REPAIR_LINK_REJECTED');
  if (entry.isDirectory()) walk(file); else files.push({ target: path.relative(payload, file).replaceAll('\\', '/'), sha256: hash(file) });
} }
walk(payload);
fs.writeFileSync(path.join(output, 'repair-manifest.json'), JSON.stringify({ version: '2.0.0.3', type: 'development-recovery-only', expected, files, preservesDatabase: true, preservesDockerVolumes: true }, null, 2));
fs.writeFileSync(path.join(output, 'Repair-Test3.cmd'), '@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Repair-Test3.ps1"\r\npause\r\n');
fs.writeFileSync(path.join(output, 'Repair-Test3.ps1'), `$ErrorActionPreference='Stop'
try {
  $app=(Get-ItemProperty -LiteralPath 'HKLM:\\Software\\SmartThinkingPro').InstallDirectory
  if (-not $app) { throw 'Installation registry entry not found.' }
  $node=Join-Path $app 'runtime/node.exe'
  & $node (Join-Path $PSScriptRoot 'support/execute.cjs') $app $PSScriptRoot
  if ($LASTEXITCODE -ne 0) { throw 'Repair or startup verification failed. Read the message and retain the backup.' }
  Write-Host 'Repair verified. Open the Smart Thinking Pro shortcut.'
} catch { Write-Error $_; exit 1 }
`);
fs.writeFileSync(path.join(output, '사용방법.txt'), 'Smart Thinking Pro Test 3 기동 복구 자료 (개발 시험용)\r\n\r\n정식 설치/업데이트 EXE가 아닙니다. 신규 데스크톱의 2.0.0.3 원본 파일이 일치할 때만 적용합니다.\r\n폴더 전체를 옮기고 Repair-Test3.cmd를 관리자 권한으로 실행하세요.\r\n먼저 변경 대상 파일을 데이터 폴더의 backups/startup-repair-*에 백업하고 해당 설치의 관리 프로세스/API만 중지합니다.\r\n누락된 web-push와 전용 하위 의존성, 서버 package 파일, 기동 도구만 수정하며 DB·컨테이너·볼륨·설비/템플릿 설정은 삭제하지 않습니다.\r\n완료 시 화면의 verification 결과 및 접속 주소를 확인하세요. 실제 로그인·CNC·알림 수신·재부팅은 별도 검증이 필요합니다.\r\n기존 파일 불일치 또는 web-push가 이미 있으면 덮어쓰지 않고 중단합니다. 오류 메시지를 전달하세요.\r\n복구를 되돌릴 때는 설치 runtime/node.exe로 support/execute.cjs를 실행하고 설치 폴더, 이 자료 폴더, --rollback, 표시된 백업 폴더를 각각 인수로 전달합니다. 이 경우 원래 의존성 누락 문제도 돌아올 수 있습니다.\r\n');
// The working npm cache/staging folder is not part of the transferable recovery package.
fs.writeFileSync(path.join(root, 'output/startup-repair-path.txt'), output);
console.log(JSON.stringify({ output, files: files.length, developmentRecoveryOnly: true }));
