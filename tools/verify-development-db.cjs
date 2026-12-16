const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const source = 'stp_staff_20261206164908';
const container = 'stp-development-database-1';

function main() {
  const [sqlPath, ...tables] = process.argv.slice(2);
  if (!sqlPath || tables.some(table => !/^public\.[a-z_][a-z0-9_]*$/.test(table))) {
    throw new Error('Usage: node tools/verify-development-db.cjs verification.sql [public.table ...]');
  }
  const sql = fs.readFileSync(sqlPath);
  const id = randomUUID().replaceAll('-', '');
  const database = 'stp_verify_' + id;
  const archive = '/tmp/' + database + '.dump';
  const output = path.join(__dirname, '..', 'output', 'db-verification', id);
  fs.mkdirSync(output, { recursive: true });
  const log = path.join(output, 'verification.log');
  const result = { database, source, tables, success: false, cleanup: false };
  let created = false;

  function postgres(step, command, args, input) {
    fs.appendFileSync(log, step + '\n');
    const execution = spawnSync('docker.exe', [
      'exec', '-i', container, 'sh', '-c',
      'exec "$0" -U "$POSTGRES_USER" "$@"', command, ...args,
    ], { input, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    fs.appendFileSync(log, (execution.stdout || '') + (execution.stderr || ''));
    if (execution.error || execution.status !== 0) {
      throw new Error(step + ' failed', { cause: execution.error });
    }
  }

  try {
    postgres('dump', 'pg_dump', [
      '--dbname', source, '--format=custom', '--file', archive,
      ...tables.map(table => '--table=' + table),
    ]);
    postgres('create', 'createdb', [database]);
    created = true;
    postgres('restore', 'pg_restore', ['--exit-on-error', '--no-owner', '--dbname', database, archive]);
    postgres('verify', 'psql', ['-X', '--set', 'ON_ERROR_STOP=1', '--dbname', database], sql);
    result.success = true;
  } catch (error) {
    result.error = error.message;
  } finally {
    const cleanupErrors = [];
    if (created) {
      try {
        postgres('drop temporary verification database', 'dropdb', ['--if-exists', database]);
      } catch (error) {
        cleanupErrors.push(error.message);
      }
    }
    const remove = spawnSync('docker.exe', ['exec', container, 'rm', '-f', '--', archive], { encoding: 'utf8', windowsHide: true });
    if (remove.error || remove.status !== 0) {
      cleanupErrors.push('remove temporary archive failed');
      fs.appendFileSync(log, remove.stderr || '');
    }
    result.cleanup = cleanupErrors.length === 0;
    if (cleanupErrors.length) result.cleanupErrors = cleanupErrors;
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    process.stdout.write(output + '\n');
    if (!result.success || !result.cleanup) process.exitCode = 1;
  }
}

main();
