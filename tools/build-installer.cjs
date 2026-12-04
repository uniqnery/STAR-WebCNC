// Builds a clean Windows installation-test payload; never reads the operating .env or database.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { preflight, packageRelease } = require('./release-package.cjs');
const { auditDeclarations, auditPayload } = require('./verify-runtime-dependencies.cjs');
const { verifyWindowsIcon } = require('./windows-icon.cjs');
const root = path.resolve(__dirname, '..');
const product = require('../installer/product.json');
const build = path.join(root, 'output', 'installer-build');
const payload = path.join(build, 'payload');
const release = path.join(payload, 'releases', product.version);
const dependency = path.join(release, 'server');
const compiler = process.env.INNO_ISCC || path.join(root, 'output', 'installer-tools', 'inno', 'ISCC.exe');
const logFile = path.join(root, 'output', 'installer-build.log');
const hqRegistrationCodeHash = fs.readFileSync(path.join(root, 'installer/hq-registration.sha256'), 'utf8').trim();
if (!/^[a-f0-9]{64}$/.test(hqRegistrationCodeHash)) throw new Error('HQ registration verifier missing or invalid');
require('./hq-registration.cjs').readPrivateCode(root, hqRegistrationCodeHash);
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
  verifyWindowsIcon(root);
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows x64 builder required');
  if (typeof require('node:module').registerHooks !== 'function') throw new Error('Installer build requires a Node version with registerHooks (22.15+); use the validated Node 24 runtime.');
  if (!fs.existsSync(compiler)) throw new Error('Set INNO_ISCC to the official Inno Setup compiler');
  const dirty = execFileSync('git.exe', ['status', '--porcelain'], { cwd: root, windowsHide: true, encoding: 'utf8' }).trim().length > 0;
  if (dirty && !process.argv.includes('--trial')) throw new Error('Commit the release source first, or explicitly use --trial for an uncommitted test build.');
  preflight(root, product.version);
  if (process.argv.includes('--compile-only') || process.argv.includes('--refresh-app')) {
    throw new Error('Partial payload rebuild disabled. Use a clean full build for each new version.');
  }
  fs.mkdirSync(path.join(root, 'output'), { recursive: true });
  fs.writeFileSync(logFile, 'Smart Thinking Pro installation-test build\n');
  if (fs.existsSync(build)) throw new Error('Build directory already exists. Preserve the previous artifact and choose a clean output/installer-build directory.');
  fs.mkdirSync(dependency, { recursive: true });
  console.log('Building API and static web app...');
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/server']);
  auditDeclarations(root);
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/web']);
  run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], path.join(root, 'packages/web'), { ...process.env, VITE_API_URL: '', VITE_WS_URL: '/ws', VITE_CAMERA_SHARED: '1', VITE_INSTALLATION: '1' });
  copy('packages/server/dist', path.join(dependency, 'dist'));
  copy('packages/server/prisma/schema.prisma', path.join(dependency, 'prisma', 'schema.prisma'));
  copy('packages/web/dist', path.join(release, 'web'));
  copy('installer/runtime', path.join(payload, 'runtime'));
  copy('installer/assets', path.join(payload, 'assets'));
  verifyWindowsIcon(root, payload);
  copy('installer/migrations', path.join(release, 'migrations'));
  fs.copyFileSync(process.execPath, path.join(payload, 'runtime', 'node.exe'));
  copy('installer/cloudflare-runtime.json', path.join(payload, 'cloudflare-runtime.json'));
  run(process.execPath, [path.join(root, 'tools/prepare-cloudflare.cjs'), path.join(payload, 'runtime')]);
  // Preserve installed dependency licenses; Node's own full license is fetched by the builder below.
  const server = require('../packages/server/package.json');
  const sourceLock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const dependencies = Object.fromEntries(Object.keys(server.dependencies).map(name => {
    const locked = sourceLock.packages[`packages/server/node_modules/${name}`] || sourceLock.packages[`node_modules/${name}`];
    if (!locked?.version) throw new Error(`Missing locked dependency: ${name}`);
    return [name, locked.version];
  }));
  dependencies.prisma = (sourceLock.packages['packages/server/node_modules/prisma'] || sourceLock.packages['node_modules/prisma']).version;
  fs.writeFileSync(path.join(dependency, 'package.json'), JSON.stringify({ name: 'smart-thinking-pro-runtime', version: product.version, private: true, dependencies }, null, 2));
  console.log('Preparing isolated production dependencies...');
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  run(process.execPath, [npmCli, 'install', '--omit=dev', '--no-audit', '--no-fund'], dependency);
  // Runtime packages, including native/FFmpeg assets, come from the isolated install.
  run(process.execPath, [path.join(dependency, 'node_modules/prisma/build/index.js'), 'generate', '--schema', 'prisma/schema.prisma'], dependency);
  auditPayload(dependency);
  const baseline = execFileSync(process.execPath, [path.join(dependency, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(dependency, 'prisma/schema.prisma'), '--script'], { cwd: dependency, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  fs.writeFileSync(path.join(release, 'schema.sql'), baseline);
  console.log('Publishing self-contained CNC agent...');
  run('dotnet.exe', ['publish', 'packages/agent/StarWebCNC.Agent', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-o', path.join(release, 'agent')]);
  for (const file of fs.readdirSync(path.join(release, 'agent'))) if (/^appsettings.*\.json$/.test(file)) fs.writeFileSync(path.join(release, 'agent', file), JSON.stringify({ Agent: { MachineId: 'NOT-CONFIGURED', Cnc: { IpAddress: '127.0.0.1' } } }));
  const gitHead = execFileSync('git.exe', ['rev-parse', 'HEAD'], { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  const migration = require('../installer/migrations/2.0.0.3/policy.json');
  const schemaUpdates = [{ ...migration, sqlHash: hash(path.join(root, 'installer/migrations/2.0.0.3/migration.sql')), modelHash: hash(path.join(root, 'installer/migrations/2.0.0.3/schema.prisma')) }];
  const metadata = { ...product, schemaUpdates, hqRegistrationCodeHash, sourceCommit: gitHead, containsUncommittedChanges: dirty, builtAt: new Date().toISOString(), nodeVersion: process.version, schemaHash: hash(path.join(release, 'schema.sql')) };
  fs.writeFileSync(path.join(payload, 'product.json'), JSON.stringify(metadata, null, 2));
  // License text comes from the exact official Node source tag, not the operating environment.
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE' -OutFile '${path.join(payload, 'runtime', 'NODE-LICENSE.txt').replaceAll("'", "''")}'`]);
  require('./hq-registration.cjs').assertPublicPayload(root, payload, hqRegistrationCodeHash);
  console.log('Compiling installation EXE...');
  // Each future installation carries the exact program inventory for diagnosis and repair.
  const programFiles = [];
  function inventory(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('PAYLOAD_LINK_NOT_ALLOWED');
      if (entry.isDirectory()) inventory(file);
      else if (file !== path.join(payload, 'product.json')) programFiles.push({ path: path.relative(payload, file).replaceAll('\\', '/'), sha256: hash(file) });
    }
  }
  inventory(payload); metadata.programFiles = programFiles;
  fs.writeFileSync(path.join(payload, 'product.json'), JSON.stringify(metadata, null, 2));
  compileAndPackage(metadata);
}
try { buildPackage(); } catch (error) { console.error(error.message); console.error('See output/installer-build.log.'); process.exitCode = 1; }
