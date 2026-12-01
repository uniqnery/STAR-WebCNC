// Isolated PostgreSQL schema + temporary files only. Never connects to MQTT/CNC.
// Build first: tsc -p packages/server --outDir output/template-identity/server
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
process.loadEnvFile(path.join(root, 'packages/server/.env'));
process.env.NODE_ENV = 'test';
const schema = 'template_identity_verify_' + randomUUID().replaceAll('-', '');
if (!/^template_identity_verify_[a-f0-9]{32}$/.test(schema)) throw Error('UNSAFE_SCHEMA');
const folder = path.join(root, 'output/template-identity', schema);
fs.mkdirSync(folder, { recursive: true });
process.env.TEMPLATES_DIR = path.join(folder, 'templates');
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set('schema', schema);
const { PrismaClient } = require('@prisma/client');
const admin = new PrismaClient();
const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
const built = name => require(path.join(root, 'output/template-identity/server', name));
const evidence = [];
function checked(name) { evidence.push(name); console.log('PASS ' + name); }
const actor = { id: randomUUID(), role: 'HQ_ENGINEER', username: 'isolated-test', ipAddress: '127.0.0.1' };
async function main() {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  try {
    assert.equal((await db.$queryRawUnsafe('SELECT current_schema() AS schema'))[0].schema, schema);
    for (const table of ['templates', 'machines', 'audit_logs']) {
      await admin.$executeRawUnsafe(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
    }
    // This check deliberately requires the pre-migration baseline.
    const columns = await db.$queryRawUnsafe('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2', schema, 'templates');
    assert(!columns.some(c => c.column_name === 'counter_source_key'), 'Run migration verification against the supported pre-migration baseline');
    const id = randomUUID();
    await db.$executeRawUnsafe(`INSERT INTO templates (id,template_id,version,name,cnc_type,series_name,updated_at)
      VALUES ($1,'LEGACY_A','1.0','test','FANUC','test',date_trunc('milliseconds',NOW()))`, id);
    await db.$executeRawUnsafe(`ALTER TABLE machines ADD CONSTRAINT test_template_fk FOREIGN KEY (template_id) REFERENCES templates(id)`);
    await db.$executeRawUnsafe(`INSERT INTO machines (id,machine_id,name,template_id,ip_address,updated_at)
      VALUES ($1,'MC-TEST','isolated',$2,'127.0.0.1',NOW())`, randomUUID(), id);
    const baseline = await db.$queryRawUnsafe('SELECT * FROM templates ORDER BY id');
    const pg = 'C:/Program Files/PostgreSQL/17/bin';
    const connection = new URL(process.env.DATABASE_URL);
    const pgEnv = { ...process.env, PGPASSWORD: decodeURIComponent(connection.password) };
    const args = ['-h', connection.hostname, '-p', connection.port || '5432', '-U', decodeURIComponent(connection.username), '-d', connection.pathname.slice(1)];
    const dump = path.join(folder, 'baseline.dump');
    execFileSync(path.join(pg, 'pg_dump.exe'), [...args, '-n', schema, '-Fc', '-f', dump], { env: pgEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const sql = fs.readFileSync(path.join(root, 'packages/server/prisma/migrations/20261201010000_template_identity/migration.sql'), 'utf8');
    for (const statement of sql.replace(/--[^\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    checked('migration preserves existing code as counter source key');
    // Bind the compiled services to this isolated database before loading them.
    built('lib/prisma').prisma = db;
    const sync = built('lib/templateSync');
    const persistence = built('lib/templatePersistence');
    const rules = built('lib/templateIdentityRules');
    const { classifyCounter } = built('lib/counterTracking');
    let template = await db.template.findUniqueOrThrow({ where: { id } });
    assert.equal(template.counterSourceKey, 'LEGACY_A');
    await sync.exportTemplateToFile(template);
    for (const code of ['RENAMED_B', 'RENAMED_C', 'LEGACY_A']) {
      const before = template.templateId;
      template = await persistence.persistTemplateUpdate(template, { templateId: code }, template.updatedAt, actor);
      assert.equal(template.id, id);
      assert.equal(template.counterSourceKey, 'LEGACY_A');
      assert.equal((await db.machine.findFirst()).templateId, id);
      assert(!fs.existsSync(path.join(process.env.TEMPLATES_DIR, rules.templateFilename(before))));
      assert(fs.existsSync(path.join(process.env.TEMPLATES_DIR, rules.templateFilename(code))));
    }
    assert.equal(await db.auditLog.count({ where: { action: 'template.rename' } }), 3);
    checked('A→B→C→A keeps UUID, machine FK, counter source and rename audit');
    await sync.syncTemplatesFromFiles();
    assert.equal(await db.template.count(), 1);
    template = await db.template.findUniqueOrThrow({ where: { id } });
    checked('restart file import cannot resurrect retired template names');
    for (const code of ['legacy_a', 'LEGACY_A']) {
      template = await persistence.persistTemplateUpdate(template, { templateId: code }, template.updatedAt, actor);
      const active = fs.readdirSync(process.env.TEMPLATES_DIR).filter(name => name.toLowerCase() === 'legacy_a.json');
      assert.equal(active.length, 1);
      assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.TEMPLATES_DIR, active[0]))).templateId, code);
    }
    checked('Windows case-only rename keeps exactly one active file');
    await db.template.create({ data: { templateId: 'Other', name: 'other', version: '1', cncType: 'FANUC', seriesName: 'test' } });
    await assert.rejects(persistence.assertTemplateCodeAvailable('other', template), { code: 'TEMPLATE_ID_CONFLICT' });
    fs.writeFileSync(path.join(process.env.TEMPLATES_DIR, 'occupied.json'), '{}');
    await assert.rejects(persistence.assertTemplateCodeAvailable('occupied', template), { code: 'TEMPLATE_FILE_CONFLICT' });
    fs.unlinkSync(path.join(process.env.TEMPLATES_DIR, 'occupied.json'));
    checked('case-insensitive DB duplicates and occupied files are rejected');
    const parallel = await Promise.allSettled(['first', 'second'].map(name => persistence.persistTemplateUpdate(template, { name }, template.updatedAt, actor)));
    assert.equal(parallel.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(parallel.find(r => r.status === 'rejected').reason.code, 'TEMPLATE_CONFLICT');
    template = await db.template.findUniqueOrThrow({ where: { id } });
    checked('two editors with the same revision cannot overwrite each other');
    const originalRename = fsp.rename;
    fsp.rename = async () => { throw Object.assign(Error('injected isolated disk failure'), { code: 'EACCES' }); };
    try {
      await assert.rejects(persistence.persistTemplateUpdate(template, { templateId: 'RECOVERED' }, template.updatedAt, actor), { code: 'TEMPLATE_FILE_PENDING' });
    } finally { fsp.rename = originalRename; }
    assert.equal((await db.template.findUniqueOrThrow({ where: { id } })).templateId, 'RECOVERED');
    assert.equal(await db.templateFileOperation.count({ where: { completedAt: null } }), 1);
    assert(fs.existsSync(path.join(process.env.TEMPLATES_DIR, 'LEGACY_A.json')));
    // Child process simulates an actual restart, not an in-memory retry.
    const recovery = `const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();require(${JSON.stringify(path.join(root, 'output/template-identity/server/lib/prisma'))}).prisma=db;require(${JSON.stringify(path.join(root, 'output/template-identity/server/lib/templateSync'))}).syncTemplatesFromFiles().then(()=>db.$disconnect()).catch(async()=>{await db.$disconnect();process.exit(1)});`;
    execFileSync(process.execPath, ['-e', recovery], { cwd: root, env: { ...process.env, DATABASE_URL: url.toString() }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    await persistence.recoverTemplateFileOperations();
    assert.equal(await db.templateFileOperation.count({ where: { completedAt: null } }), 0);
    assert(!fs.existsSync(path.join(process.env.TEMPLATES_DIR, 'LEGACY_A.json')));
    assert(fs.existsSync(path.join(process.env.TEMPLATES_DIR, 'RECOVERED.json')));
    assert.equal(await db.template.count(), 2);
    template = await db.template.findUniqueOrThrow({ where: { id } });
    checked('disk failure is reported; new process recovers before import; retry is idempotent');
    const sample = { at: '2026-12-01T01:00:00Z', sessionId: id, programNo: 'O1234', count: 100, preset: 200, counterSource: template.counterSourceKey + ':path1:pcode:10001:preset:pcode:10000' };
    const event = { current: { ...sample, at: '2026-12-01T01:00:01Z', count: 101 }, previous: sample, counterBefore: sample, gap: false };
    assert.deepEqual(classifyCounter(event), { kind: 'increment', quality: 'confirmed', quantity: 1 });
    assert.equal(classifyCounter({ ...event, current: { ...event.current, counterSource: 'different-address' } }).kind, 'source_changed');
    const exported = JSON.parse(fs.readFileSync(path.join(process.env.TEMPLATES_DIR, 'RECOVERED.json')));
    assert(!('counterSourceKey' in exported));
    assert(!('id' in exported));
    assert.notEqual((await db.template.findUnique({ where: { templateId: 'Other' } })).counterSourceKey, template.counterSourceKey);
    checked('rename counts 100→101 as +1; actual address changes remain review; exports omit identity keys');
    // Verify real backup restore after the migration/new writes, in this schema only.
    await db.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    execFileSync(path.join(pg, 'pg_restore.exe'), [...args, '--exit-on-error', '--no-owner', dump], { env: pgEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const restored = await db.$queryRawUnsafe('SELECT * FROM templates ORDER BY id');
    assert.deepEqual(restored, baseline);
    assert.equal((await db.$queryRawUnsafe('SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema=$1 AND column_name=$2', schema, 'counter_source_key'))[0].n, 0);
    checked('PostgreSQL backup restores pre-migration rows and schema exactly');
    fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify({ at: new Date().toISOString(), schema, passed: evidence, operationalChanges: false }, null, 2));
    console.log(JSON.stringify({ passed: evidence.length, evidence: path.join(folder, 'result.json'), liveDataChanged: false }));
  } finally {
    await db.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch(async error => { console.error(error.message); await db.$disconnect(); await admin.$disconnect(); process.exitCode = 1; });
