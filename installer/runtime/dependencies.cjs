const fs = require('node:fs'), path = require('node:path');
const { createRequire, registerHooks, isBuiltin } = require('node:module');
const { fileURLToPath } = require('node:url');
function inside(root, target) {
  if (!fs.existsSync(root) || !fs.existsSync(target)) return false;
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(target));
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
function assertInstalled(serverRoot) {
  serverRoot = path.resolve(serverRoot);
  const file = path.join(serverRoot, 'package.json'), manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const dependency = createRequire(file), modules = path.join(serverRoot, 'node_modules');
  for (const name of Object.keys(manifest.dependencies || {})) {
    let resolved;
    try { resolved = dependency.resolve(name); }
    catch { throw new Error(`RUNTIME_DEPENDENCY_MISSING: ${name}`); }
    if (!inside(modules, resolved)) throw new Error(`RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE: ${name}`);
  }
  return Object.keys(manifest.dependencies || {}).length;
}
function restrictResolution(roots) {
  if (typeof registerHooks !== 'function') throw new Error('PACKAGED_NODE_VERSION_UNSUPPORTED');
  return registerHooks({ resolve(specifier, context, nextResolve) {
    if (isBuiltin(specifier)) return nextResolve(specifier, context);
    const result = nextResolve(specifier, context);
    if (result.url.startsWith('file:') && !roots.some(root => inside(root, fileURLToPath(result.url)))) {
      throw new Error(`RUNTIME_DEPENDENCY_OUTSIDE_PACKAGE: ${specifier}`);
    }
    return result;
  } });
}
module.exports = { inside, assertInstalled, restrictResolution };
