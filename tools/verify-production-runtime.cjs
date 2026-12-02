// Clean dependency installation check only. Does not connect to any database or CNC.
const fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { auditDeclarations, auditPayload } = require('./verify-runtime-dependencies.cjs');
const root = path.resolve(__dirname, '..'), output = path.join(root, 'output/runtime-dependency-check', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(output, { recursive: true });
const source = require('../packages/server/package.json'), lock = require('../package-lock.json');
const names = [...Object.keys(source.dependencies), 'prisma'];
const dependencies = Object.fromEntries(names.map(name => {
  const entry = lock.packages[`packages/server/node_modules/${name}`] || lock.packages[`node_modules/${name}`];
  if (!entry?.version) throw Error('LOCK_ENTRY_MISSING: ' + name);
  return [name, entry.version];
}));
fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({ name: 'stp-production-dependency-check', private: true, version: '1.0.0', dependencies }, null, 2));
fs.mkdirSync(path.join(output, 'prisma')); fs.copyFileSync(path.join(root, 'packages/server/prisma/schema.prisma'), path.join(output, 'prisma/schema.prisma'));
fs.cpSync(path.join(root, 'packages/server/dist'), path.join(output, 'dist'), { recursive: true });
const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
execFileSync(process.execPath, [npm, 'install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: output, windowsHide: true, stdio: 'inherit', timeout: 240000 });
execFileSync(process.execPath, [path.join(output, 'node_modules/prisma/build/index.js'), 'generate', '--schema', 'prisma/schema.prisma'], { cwd: output, windowsHide: true, stdio: 'inherit', timeout: 60000 });
const result = { at: new Date().toISOString(), output, declarationImports: auditDeclarations(root), ...auditPayload(output), copiedDevelopmentNodeModules: false, databaseContacted: false };
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(root, 'output/runtime-dependency-result-path.txt'), path.join(output, 'result.json'));
console.log(JSON.stringify(result, null, 2));
