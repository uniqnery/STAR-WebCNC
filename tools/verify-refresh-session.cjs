// Isolated PostgreSQL schema only; no MQTT, CNC or existing-account writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile),root=path.resolve(__dirname,'..');process.loadEnvFile(path.join(root,'packages/server/.env'));
const {PrismaClient}=require('@prisma/client'),admin=new PrismaClient({log:[]}),schema='auth_refresh_verify_'+crypto.randomBytes(12).toString('hex');
const url=new URL(process.env.DATABASE_URL);url.searchParams.set('schema',schema);const db=new PrismaClient({datasources:{db:{url:url.toString()}},log:[]});
const {rotateRefreshSession,revokeRefreshSession}=require('../packages/server/dist/auth/refreshSession.js'),{generateRefreshToken,verifyRefreshToken}=require('../packages/server/dist/auth/jwt.js');
const checks=[];let created=false;
async function seed(user){const issued=generateRefreshToken(user.id,true,user.authVersion);await db.refreshToken.create({data:{userId:user.id,jti:issued.jti,expiresAt:issued.expiresAt}});return verifyRefreshToken(issued.token);}
async function main(){
 assert(/^auth_refresh_verify_[a-f0-9]{24}$/.test(schema));await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);created=true;
 await admin.$executeRawUnsafe(`CREATE TABLE "${schema}".users (LIKE public.users INCLUDING DEFAULTS)`);await admin.$executeRawUnsafe(`CREATE TABLE "${schema}".refresh_tokens (LIKE public.refresh_tokens INCLUDING ALL)`);
 await admin.$executeRawUnsafe(`ALTER TABLE "${schema}".users ADD PRIMARY KEY (id)`);
 await admin.$executeRawUnsafe(`CREATE TYPE "${schema}"."UserRole" AS ENUM ('USER','ADMIN','HQ_ENGINEER')`);
 await admin.$executeRawUnsafe(`ALTER TABLE "${schema}".users ALTER COLUMN role DROP DEFAULT`);
 await admin.$executeRawUnsafe(`ALTER TABLE "${schema}".users ALTER COLUMN role TYPE "${schema}"."UserRole" USING role::text::"${schema}"."UserRole"`);
 await admin.$executeRawUnsafe(`ALTER TABLE "${schema}".users ALTER COLUMN role SET DEFAULT 'USER'::"${schema}"."UserRole"`);
 assert.equal((await db.$queryRawUnsafe('SELECT current_schema() AS schema'))[0].schema,schema);
 const user=await db.user.create({data:{username:'isolated_'+crypto.randomBytes(6).toString('hex'),displayName:'isolated verification',passwordHash:'not-a-login-password',role:'USER',isApproved:true}});
 const original=await seed(user),other=await seed(user);
 const rotations=await Promise.all(Array.from({length:8},()=>rotateRefreshSession(db,original)));
 assert.equal(new Set(rotations.map(r=>r.token)).size,1);assert.equal(await db.refreshToken.count(),3);checks.push('8 parallel transactions return exactly one identical successor');
 const worker=`const {PrismaClient}=require('@prisma/client'),db=new PrismaClient({datasources:{db:{url:process.env.AUTH_TEST_DB}},log:[]});require(process.env.AUTH_TEST_HELPER).rotateRefreshSession(db,JSON.parse(process.env.AUTH_TEST_PAYLOAD)).then(r=>console.log(require('node:crypto').createHash('sha256').update(r.token).digest('hex'))).finally(()=>db.$disconnect()).catch(()=>process.exitCode=1);`;
 const hashes=await Promise.all(Array.from({length:3},()=>exec(process.execPath,['-e',worker],{cwd:root,env:{...process.env,AUTH_TEST_DB:url.toString(),AUTH_TEST_HELPER:path.join(root,'packages/server/dist/auth/refreshSession.js'),AUTH_TEST_PAYLOAD:JSON.stringify(original)},windowsHide:true,timeout:30000})));
 assert(hashes.every(h=>h.stdout.trim()===crypto.createHash('sha256').update(rotations[0].token).digest('hex')));assert.equal(await db.refreshToken.count(),3);checks.push('3 separate Node processes recover the same committed session');
 const child=verifyRefreshToken(rotations[0].token),next=await rotateRefreshSession(db,child),current=verifyRefreshToken(next.token);assert.equal((await rotateRefreshSession(db,original)).token,next.token);checks.push('a delayed parent request converges to the current successor without rotating again');
 await db.refreshToken.update({where:{jti:original.jti},data:{revokedAt:new Date(Date.now()-61000)}});await assert.rejects(rotateRefreshSession(db,original),e=>e.code==='INVALID_REFRESH_TOKEN');
 assert.equal((await db.refreshToken.findUnique({where:{jti:other.jti}})).revokedAt,null);assert.equal((await db.refreshToken.findUnique({where:{jti:current.jti}})).revokedAt,null);checks.push('old token outside 60-second window rejected; other devices and current session retained');
 await db.user.update({where:{id:user.id},data:{authVersion:1}});await assert.rejects(rotateRefreshSession(db,current),e=>e.code==='SESSION_REVOKED');await db.user.update({where:{id:user.id},data:{authVersion:0,isActive:false}});await assert.rejects(rotateRefreshSession(db,current),e=>e.code==='ACCOUNT_DISABLED');await db.user.update({where:{id:user.id},data:{isActive:true}});checks.push('password/session version change and disabled account still reject renewal');
 await revokeRefreshSession(db,child);await assert.rejects(rotateRefreshSession(db,current),e=>e.code==='INVALID_REFRESH_TOKEN');assert.equal((await db.refreshToken.findUnique({where:{jti:other.jti}})).revokedAt,null);checks.push('logout through a rotated token revokes only its current descendant');
 await Promise.allSettled([rotateRefreshSession(db,other),revokeRefreshSession(db,other)]);assert.equal(await db.refreshToken.count({where:{revokedAt:null}}),0);checks.push('logout racing rotation cannot leave an active successor');
 const failure=await seed(user),count=await db.refreshToken.count();
 await db.$executeRawUnsafe(`CREATE FUNCTION "${schema}".reject_rotation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.revoke_reason='ROTATED' THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$`);
 await db.$executeRawUnsafe(`CREATE TRIGGER reject_rotation BEFORE UPDATE ON "${schema}".refresh_tokens FOR EACH ROW EXECUTE FUNCTION "${schema}".reject_rotation()`);
 await assert.rejects(rotateRefreshSession(db,failure));assert.equal(await db.refreshToken.count(),count);assert.equal((await db.refreshToken.findUnique({where:{jti:failure.jti}})).revokedAt,null);checks.push('transaction failure rolls back successor insertion and keeps parent usable');
 const report={success:true,checks,existingAccountsChanged:false,physicalCncContacted:false};fs.writeFileSync(path.join(root,'output/auth-refresh-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(error=>{console.error(JSON.stringify({failure:true,name:error.name,code:error.code,sqlState:error.meta?.code,sqlMessage:error.meta?.message,checks,frames:String(error.stack).split('\n').filter(line=>/^\s+at /.test(line)).slice(0,6)}));process.exitCode=1;}).finally(async()=>{await db.$disconnect();if(created)await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);await admin.$disconnect();});
