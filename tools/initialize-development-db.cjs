// Explicit setup for the isolated desktop development database. Never starts Agents.
const path = require('node:path'), { execFileSync } = require('node:child_process');
function validateDevelopmentEnvironment(env) {
  if (env.INSTALLATION_ROOT) throw Error('DEVELOPMENT_MUST_NOT_ATTACH_INSTALLED_RUNTIME');
  if (env.TEMPLATES_DIR && path.resolve(env.TEMPLATES_DIR).toLowerCase() !== path.resolve(__dirname, '../templates').toLowerCase())
    throw Error('DEVELOPMENT_TEMPLATE_DIRECTORY_MUST_BE_SEPARATE');
  for (const [key, protocols, port] of [
    ['DATABASE_URL', ['postgresql:', 'postgres:'], '17401'],
    ['REDIS_URL', ['redis:'], '17402'], ['MQTT_BROKER_URL', ['mqtt:'], '17403'],
  ]) {
    let url; try { url = new URL(env[key]); } catch { throw Error('DEVELOPMENT_ENV_INVALID_' + key); }
    if (!protocols.includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== port)
      throw Error('DEVELOPMENT_ENV_ISOLATION_REQUIRED_' + key);
    if (key === 'DATABASE_URL' && (url.pathname !== '/smartthinkingpro_dev' || url.username !== 'smartthinkingpro_dev'
      || !url.password || (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')))
      throw Error('DEVELOPMENT_DATABASE_IDENTITY_REQUIRED');
  }
  if (env.HOST !== '127.0.0.1') throw Error('DEVELOPMENT_LOOPBACK_HOST_REQUIRED');
}
async function main() {
  const root = path.resolve(__dirname, '..'), server = path.join(root, 'packages/server');
  process.loadEnvFile(path.join(server, '.env')); validateDevelopmentEnvironment(process.env);
  const run = (script, args) => execFileSync(process.execPath, [script, ...args], { cwd: server, env: process.env, windowsHide: true, stdio: 'inherit', timeout: 120000 });
  const prisma = require.resolve('prisma/build/index.js', { paths: [server] });
  run(prisma, ['generate', '--schema', 'prisma/schema.prisma']);
  // No force-reset/accept-data-loss and no demo seed or installed data import.
  run(prisma, ['db', 'push', '--skip-generate', '--schema', 'prisma/schema.prisma']);
  run(require.resolve('typescript/bin/tsc'), ['-p', path.join(server, 'tsconfig.json')]);
  const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [server] }));
  const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try { await require(path.join(server, 'dist/auth/companyRegistration.js')).initializeCompanyRegistration(db); }
  finally { await db.$disconnect(); }
  console.log('Isolated development database prepared. No Agent or installed service was started.');
}
module.exports = { validateDevelopmentEnvironment };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
