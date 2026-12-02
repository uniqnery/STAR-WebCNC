const fs = require('node:fs'), path = require('node:path');
const { isBuiltin, createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const guard = require('../installer/runtime/dependencies.cjs');
function importedPackages(folder) {
  const packages = new Set();
  function walk(directory) { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (file.endsWith('.js')) {
      const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      function visit(node) {
        let name;
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) name = node.moduleSpecifier.text;
        if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === 'require') && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) name = node.arguments[0].text;
        if (name && !name.startsWith('.') && !path.isAbsolute(name) && !isBuiltin(name)) packages.add(name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]);
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  } }
  walk(folder); return [...packages].sort();
}
function auditDeclarations(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages/server/package.json')));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json')));
  const imports = importedPackages(path.join(root, 'packages/server/dist'));
  for (const name of imports) {
    if (!manifest.dependencies[name]) throw new Error(`UNDECLARED_SERVER_RUNTIME_DEPENDENCY: ${name}`);
    if (lock.packages['packages/server'].dependencies[name] !== manifest.dependencies[name]) throw new Error(`SERVER_LOCK_MISMATCH: ${name}`);
  }
  return imports;
}
function auditPayload(serverRoot) {
  serverRoot = path.resolve(serverRoot);
  guard.assertInstalled(serverRoot);
  const dependency = createRequire(path.join(serverRoot, 'package.json'));
  const manifest = JSON.parse(fs.readFileSync(path.join(serverRoot, 'package.json')));
  for (const name of importedPackages(path.join(serverRoot, 'dist'))) {
    if (!manifest.dependencies[name]) throw new Error(`UNDECLARED_PACKAGED_DEPENDENCY: ${name}`);
    if (!guard.inside(path.join(serverRoot, 'node_modules'), dependency.resolve(name))) throw new Error(`RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE: ${name}`);
  }
  // A fresh process loads actual production entry points with nested resolution restricted.
  const script = `const g=require(process.argv[1]);g.restrictResolution([process.argv[2]]);const r=require('node:module').createRequire(require('node:path').join(process.argv[2],'package.json'));for(const n of Object.keys(r('./package.json').dependencies)){if(n!=='prisma')r(n)}`;
  const result = spawnSync(process.execPath, ['-e', script, path.resolve(__dirname, '../installer/runtime/dependencies.cjs'), path.resolve(serverRoot)], { windowsHide: true, encoding: 'utf8', timeout: 30000, env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' } });
  if (result.error || result.status !== 0) throw new Error(`PACKAGED_DEPENDENCY_LOAD_FAILED: ${(result.stderr || result.error?.message || '').slice(-3000)}`);
  return { dependencies: Object.keys(manifest.dependencies).length, imports: importedPackages(path.join(serverRoot, 'dist')).length };
}
module.exports = { importedPackages, auditDeclarations, auditPayload };
if (require.main === module) {
  try {
    const root = path.resolve(__dirname, '..');
    const imports = auditDeclarations(root);
    console.log(JSON.stringify({ declaredImports: imports, ...(process.argv[2] ? auditPayload(path.resolve(process.argv[2])) : {}) }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
