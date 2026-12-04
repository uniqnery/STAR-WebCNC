// Real PostgreSQL import/export in a disposable schema and folder; no MQTT/CNC.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
process.loadEnvFile('packages/server/.env');
const schema = 'pmc_import_verify_' + randomBytes(10).toString('hex');
const folder = path.resolve('output', schema), checks = [];
if (!/^pmc_import_verify_[a-f0-9]{20}$/.test(schema)) throw Error('UNSAFE_SCHEMA');
fs.mkdirSync(folder, { recursive: true }); process.env.TEMPLATES_DIR = folder;
const { PrismaClient } = require('@prisma/client'), admin = new PrismaClient();
const url = new URL(process.env.DATABASE_URL); url.searchParams.set('schema', schema);
const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
let created = false;
async function main() {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`); created = true;
  for (const table of ['templates', 'template_file_operations'])
    await admin.$executeRawUnsafe(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
  const storage = require('../packages/server/dist/lib/prisma'); await storage.prisma.$disconnect(); storage.prisma = db;
  const sync = require('../packages/server/dist/lib/templateSync');
  const source = JSON.parse(fs.readFileSync('templates/SR-20J2B_FANUC_31i-B_V1.json', 'utf8'));
  const file = path.join(folder, source.templateId + '.json');
  fs.writeFileSync(file, JSON.stringify(source)); await sync.syncTemplatesFromFiles();
  const first = await db.template.findUniqueOrThrow({ where: { templateId: source.templateId } });
  assert.equal(first.pmcMessages.length, 5); assert.deepEqual(first.pmcMessages, source.pmcMessages); checks.push('real file creates five exact PMC messages');
  const newer = [{ id: 'new-message', pmcAddr: 'R12.3', message: '파일 변경 반영' }];
  fs.writeFileSync(file, JSON.stringify({ ...source, pmcMessages: newer })); await sync.syncTemplatesFromFiles();
  let row = await db.template.findUniqueOrThrow({ where: { id: first.id } }); assert.deepEqual(row.pmcMessages, newer); assert.equal(row.counterSourceKey, first.counterSourceKey); checks.push('existing UUID and counter source preserved on message update');
  await sync.exportTemplateToFile(row); const exported = JSON.parse(fs.readFileSync(file));
  await db.template.delete({ where: { id: first.id } }); await sync.syncTemplatesFromFiles();
  row = await db.template.findUniqueOrThrow({ where: { templateId: source.templateId } });
  for (const [key, value] of Object.entries(exported)) assert.deepEqual(row[key], value, key);
  checks.push('every exported file field survives import into an empty template table');
  const legacy = { ...exported }; delete legacy.pmcMessages; fs.writeFileSync(file, JSON.stringify(legacy));
  await sync.syncTemplatesFromFiles(); await sync.syncTemplatesFromFiles();
  assert.deepEqual((await db.template.findUniqueOrThrow({ where: { id: row.id } })).pmcMessages, newer); checks.push('legacy omission and repeated startup preserve existing messages');
  fs.writeFileSync(file, JSON.stringify({ ...exported, pmcMessages: [] })); await sync.syncTemplatesFromFiles();
  assert.deepEqual((await db.template.findUniqueOrThrow({ where: { id: row.id } })).pmcMessages, []); checks.push('explicit empty array intentionally clears messages');
  const report = { success: true, checks, customerDatabaseChanged: false, cncContacted: false };
  fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, evidence: folder }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  await db.$disconnect(); if (created) await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); await admin.$disconnect();
});
