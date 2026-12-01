// Builds a clean Windows installation-test payload; never reads the operating .env or database.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { preflight, packageRelease } = require('./release-package.cjs');
const root = path.resolve(__dirname, '..');
const product = require('../installer/product.json');
const build = path.join(root, 'output', 'installer-build');
const payload = path.join(build, 'payload');
const release = path.join(payload, 'releases', product.version);
const dependency = path.join(release, 'server');
const compiler = process.env.INNO_ISCC || path.join(root, 'output', 'installer-tools', 'inno', 'ISCC.exe');
const logFile = path.join(root, 'output', 'installer-build.log');
const keyHash = fs.readFileSync(path.join(root, 'installer', 'install-key.sha256'), 'utf8').trim();
if (!/^[a-f0-9]{64}$/.test(keyHash)) throw new Error('Installation key verifier missing or invalid');
function run(file, args, cwd = root, env = process.env) {
  const log = fs.openSync(logFile, 'a');
  try { execFileSync(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', log, log], timeout: 600000 }); }
  finally { fs.closeSync(log); }
}
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function copy(from, to) { fs.cpSync(path.join(root, from), to, { recursive: true, filter: item => !/\.(?:map|tsbuildinfo)$/.test(item) && !(from === 'packages/web/dist' && path.relative(path.join(root, from), item).split(path.sep)[0] === 'ui-preview') }); }
function compileAndPackage(metadata) {
  const artifacts = path.join(build, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  run(compiler, [`/DPayload=${payload}`, `/DBuildOutput=${artifacts}`, `/DProductVersion=${product.version}`, `/DProductDisplayName=${product.name} ${product.displayVersion}`, `/DInstallerBaseName=${path.basename(product.installerFile, '.exe')}`, `/DSchemaHash=${metadata.schemaHash}`, `/DInstallKeyHash=${keyHash}`, path.join(root, 'installer', 'SmartThinkingPro.iss')]);
  console.log(`Created: ${packageRelease({ root, metadata, exe: path.join(artifacts, product.installerFile), payload })}`);
}
function buildPackage() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows x64 builder required');
  if (!fs.existsSync(compiler)) throw new Error('Set INNO_ISCC to the official Inno Setup compiler');
  preflight(root, product.version);
  if (process.argv.includes('--compile-only') || process.argv.includes('--refresh-app')) {
    if (process.argv.includes('--refresh-app')) {
      run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/server']);
      run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/web']);
      run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], path.join(root, 'packages/web'), { ...process.env, VITE_API_URL: '', VITE_WS_URL: '/ws', VITE_CAMERA_SHARED: '1', VITE_INSTALLATION: '1' });
      copy('packages/server/dist', path.join(dependency, 'dist')); copy('packages/web/dist', path.join(release, 'web'));
    }
    const metadata = JSON.parse(fs.readFileSync(path.join(payload, 'product.json'), 'utf8'));
    copy('installer/runtime', path.join(payload, 'runtime'));
    if (metadata.version !== product.version || fs.existsSync(path.join(release, 'templates'))) throw new Error('Clean payload rebuild required for the current version');
    compileAndPackage(metadata); return;
  }
  fs.mkdirSync(path.join(root, 'output'), { recursive: true });
  fs.writeFileSync(logFile, 'Smart Thinking Pro installation-test build\n');
  if (fs.existsSync(build)) throw new Error('Build directory already exists. Preserve the previous artifact and choose a clean output/installer-build directory.');
  fs.mkdirSync(dependency, { recursive: true });
  console.log('Building API and static web app...');
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/server']);
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/web']);
  run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], path.join(root, 'packages/web'), { ...process.env, VITE_API_URL: '', VITE_WS_URL: '/ws', VITE_CAMERA_SHARED: '1', VITE_INSTALLATION: '1' });
  copy('packages/server/dist', path.join(dependency, 'dist'));
  copy('packages/server/prisma/schema.prisma', path.join(dependency, 'prisma', 'schema.prisma'));
  copy('packages/web/dist', path.join(release, 'web'));
  copy('installer/runtime', path.join(payload, 'runtime'));
  fs.copyFileSync(process.execPath, path.join(payload, 'runtime', 'node.exe'));
  // Preserve installed dependency licenses; Node's own full license is fetched by the builder below.
  const server = require('../packages/server/package.json');
  const dependencies = Object.fromEntries(Object.keys(server.dependencies).map(name => {
    const candidates = [path.join(root, 'node_modules', name, 'package.json'), path.join(root, 'packages/server/node_modules', name, 'package.json')];
    const file = candidates.find(file => fs.existsSync(file));
    if (!file) throw new Error(`Missing installed dependency: ${name}`);
    return [name, JSON.parse(fs.readFileSync(file, 'utf8')).version];
  }));
  dependencies.prisma = require('../node_modules/prisma/package.json').version;
  delete dependencies['ffmpeg-static'];
  fs.writeFileSync(path.join(dependency, 'package.json'), JSON.stringify({ name: 'smart-thinking-pro-runtime', version: '2.0.0', private: true, dependencies }, null, 2));
  console.log('Preparing isolated production dependencies...');
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  run(process.execPath, [npmCli, 'install', '--omit=dev', '--no-audit', '--no-fund'], dependency);
  // ffmpeg-static has a platform-specific asset; preserve the tested installed Windows binary and metadata.
  copy('node_modules/ffmpeg-static', path.join(dependency, 'node_modules', 'ffmpeg-static'));
  run(process.execPath, ['node_modules/prisma/build/index.js', 'generate', '--schema', 'prisma/schema.prisma'], dependency);
  const baseline = execFileSync(process.execPath, [path.join(dependency, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(dependency, 'prisma/schema.prisma'), '--script'], { cwd: dependency, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  fs.writeFileSync(path.join(release, 'schema.sql'), baseline);
  console.log('Publishing self-contained CNC agent...');
  run('dotnet.exe', ['publish', 'packages/agent/StarWebCNC.Agent', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-o', path.join(release, 'agent')]);
  for (const file of fs.readdirSync(path.join(release, 'agent'))) if (/^appsettings.*\.json$/.test(file)) fs.writeFileSync(path.join(release, 'agent', file), JSON.stringify({ Agent: { MachineId: 'NOT-CONFIGURED', Cnc: { IpAddress: '127.0.0.1' } } }));
  const gitHead = execFileSync('git.exe', ['rev-parse', 'HEAD'], { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  const metadata = { ...product, sourceCommit: gitHead, containsUncommittedChanges: true, builtAt: new Date().toISOString(), nodeVersion: process.version, schemaHash: hash(path.join(release, 'schema.sql')) };
  fs.writeFileSync(path.join(payload, 'product.json'), JSON.stringify(metadata, null, 2));
  // License text comes from the exact official Node source tag, not the operating environment.
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE' -OutFile '${path.join(payload, 'runtime', 'NODE-LICENSE.txt').replaceAll("'", "''")}'`]);
  console.log('Compiling installation EXE...');
  compileAndPackage(metadata);
}
try { buildPackage(); } catch (error) { console.error(error.message); console.error('See output/installer-build.log.'); process.exitCode = 1; }
