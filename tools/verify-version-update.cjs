// Isolated prior-version update and actual backup restoration. Never accesses customer data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process'),{createRequire}=require('node:module');
const {waitTestDatabase}=require('./wait-test-database.cjs');
const {cleanUpdateFixture}=require('./update-fixture-cleanup.cjs');
const root=path.resolve(__dirname,'..'), payload=path.resolve(process.env.STP_NEW_PAYLOAD||path.join(root,'output/installer-build/payload'));
const baseline=path.resolve(process.env.STP_TEST3_PAYLOAD||path.join(root,'output/installer-build/payload'));
const product=JSON.parse(fs.readFileSync(path.join(payload,'product.json'))),baselineProduct=JSON.parse(fs.readFileSync(path.join(baseline,'product.json')));
if(product.version===baselineProduct.version)throw Error('UPDATE_VERIFICATION_REQUIRES_DIFFERENT_BASELINE_VERSION');
const {compareVersions}=require(path.join(payload,'runtime/update-policy.cjs'));
const exerciseLegacyBackupPipe=baselineProduct.version==='2.0.0.6' && compareVersions(product.version,'2.0.0.10')>=0;
const baselineHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(baseline,'releases',baselineProduct.version,'schema.sql'))).digest('hex');
const folder=path.join(root,'output/update-smoke',crypto.randomUUID()),app=path.join(folder,'Program With Spaces'),data=path.join(folder,'Data With Spaces');
const checks=[],sleep=ms=>new Promise(r=>setTimeout(r,ms));let settings,daemon,active=false;
const docker=args=>execFileSync('docker.exe',args,{windowsHide:true,encoding:'utf8',timeout:120000}).trim();
// Parallel disposable fixtures may stop legitimately; protect every non-fixture service.
const testProjects=new Set();
for(const family of ['update-smoke','exe-install-smoke']){
 const parent=path.join(root,'output',family);if(!fs.existsSync(parent))continue;
 for(const entry of fs.readdirSync(parent,{withFileTypes:true})){if(!entry.isDirectory())continue;
  const fixtureRoot=path.join(parent,entry.name),marker=path.join(fixtureRoot,'Data With Spaces','installation.json');
  try{const saved=JSON.parse(fs.readFileSync(marker));if(saved.product==='SmartThinkingPro'&&/^[a-f0-9]{16}$/.test(saved.id)&&path.resolve(saved.installDirectory).startsWith(fixtureRoot+path.sep))testProjects.add('smartthinkingpro-'+saved.id);}catch{}
 }
}
const original=docker(['ps','--format','{{.ID}} {{.Label "com.docker.compose.project"}}']).split(/\r?\n/).filter(Boolean).map(line=>line.split(' ')).filter(([,project])=>!testProjects.has(project)).map(([id])=>id);
function cli(args){return execFileSync(path.join(app,'runtime/node.exe'),[path.join(app,'runtime/manage.cjs'),...args],{windowsHide:true,timeout:240000,stdio:'pipe'});}
function start(){const fd=fs.openSync(path.join(folder,'daemon.log'),'a');daemon=spawn(path.join(app,'runtime/node.exe'),[path.join(app,'runtime/manage.cjs'),'run'],{cwd:app,windowsHide:true,stdio:['ignore',fd,fd]});fs.closeSync(fd);active=true;}
async function ready(){for(let n=0;n<120;n++){let state;try{state=JSON.parse(fs.readFileSync(path.join(data,'status.json')));}catch{}if(state?.stage==='failed')throw Error('UPDATED_SERVER_FAILED: '+state.message);try{const r=await fetch(`http://127.0.0.1:${settings.ports.web}/health`,{signal:AbortSignal.timeout(1500)}),h=await r.json();if(r.ok&&h.installationId===settings.id&&h.services.redis&&h.services.mqtt)return;}catch{}await sleep(1000);}throw Error('UPDATED_SERVER_TIMEOUT');}
async function main(){
 fs.mkdirSync(folder,{recursive:true});fs.cpSync(baseline,app,{recursive:true});cli(['initialize',data]);settings=JSON.parse(fs.readFileSync(path.join(data,'installation.json')));if(process.env.STP_TEST_PORT_BASE){settings.ports=await require(path.join(app,'runtime/deployment.cjs')).selectPorts(Number(process.env.STP_TEST_PORT_BASE),10);fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify(settings));cli(['initialize',data]);}start();
 for(let n=0;!fs.existsSync(path.join(data,'schema.json'));n++){if(n>(exerciseLegacyBackupPipe?180:100))throw Error('OLD_SCHEMA_TIMEOUT');await sleep(1000);}
 await ready();
 // Version 6 records initial-install completion after schema creation and health readiness.
 // Do not simulate an interrupted baseline install by stopping at the schema marker alone.
 for(let n=0;n<120;n++){
  const journal=path.join(data,'install-operation.json');
  if(!fs.existsSync(journal)||JSON.parse(fs.readFileSync(journal)).stage==='healthy')break;
  if(n===119)throw Error('BASELINE_INSTALL_OPERATION_NOT_HEALTHY');
  await sleep(1000);
 }
 cli(['stop']);active=false;
 const oldDep=createRequire(path.join(app,'releases',baselineProduct.version,'server/package.json'));
 const url=`postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro`;
 const oldDb=new(oldDep('@prisma/client').PrismaClient)({datasources:{db:{url}},log:[]});
 const password=crypto.randomBytes(20).toString('hex'),username='update_'+crypto.randomBytes(4).toString('hex');let user,template,machine,production,legacyToken,originalCompanyCode,pmcProbe;
 try{
  await waitTestDatabase(oldDb);
  originalCompanyCode=await oldDb.globalSetting.findUnique({where:{key:'registration.operatorCode'}});
  user=await oldDb.user.create({data:{username,displayName:'유지할 본사 계정',passwordHash:await oldDep('bcrypt').hash(password,10),role:'HQ_ENGINEER',isApproved:true}});
  const previousSecret=process.env.JWT_REFRESH_SECRET;process.env.JWT_REFRESH_SECRET=settings.refreshSecret;
  try{const issued=oldDep('./dist/auth/jwt.js').generateRefreshToken(user.id,true,user.authVersion);await oldDb.refreshToken.create({data:{userId:user.id,jti:issued.jti,expiresAt:issued.expiresAt}});legacyToken=issued.token;}finally{if(previousSecret===undefined)delete process.env.JWT_REFRESH_SECRET;else process.env.JWT_REFRESH_SECRET=previousSecret;}
  template=await oldDb.template.create({data:{templateId:'LEGACY-UPDATE-KEEP',version:'1.0',name:'유지할 템플릿',cncType:'FANUC',seriesName:'verification',counterConfig:{preset:{number:10000}},toolLifeConfig:{preserved:true}}});
  machine=await oldDb.machine.create({data:{machineId:'MC-UPDATE-TEST',name:'유지할 설비',templateId:template.id,ipAddress:'127.0.0.1',port:1,isActive:false}});
  production=await oldDb.productionLog.create({data:{machineId:machine.id,programNo:'O1234',startTime:new Date(),endTime:new Date(),cycleTime:6,partsCount:7,status:'completed',productionName:'유지할 생산품'}});
  if(require(path.join(payload,'runtime/update-policy.cjs')).compareVersions(product.version,'2.0.0.8')>=0)
   pmcProbe=await oldDb.template.create({data:{templateId:'PMC-UPDATE-IMPORT-PROBE',version:'1',name:'isolated PMC upgrade probe',cncType:'FANUC',seriesName:'probe'}});
  if(exerciseLegacyBackupPipe){
   // Force a custom-format dump larger than the pipe buffer using only disposable, synthetic rows.
   for(let batch=0;batch<8;batch++){
    const rows=Array.from({length:100},(_,index)=>({key:'test.backup.'+(batch*100+index),value:crypto.randomBytes(2048).toString('hex')}));
    await oldDb.globalSetting.createMany({data:rows});
   }
  }
 }finally{await oldDb.$disconnect();}
 fs.writeFileSync(path.join(data,'files','retain.txt'),'existing-customer-file');fs.writeFileSync(path.join(data,'templates','keep.json'),JSON.stringify({preserve:true}));
 const probeMessages=Array.from({length:5},(_,n)=>({id:'upgrade-'+n,pmcAddr:'R1.'+n,message:'PMC upgrade message '+n}));
 if(pmcProbe)fs.writeFileSync(path.join(data,'templates','pmc-probe.json'),JSON.stringify({...pmcProbe,pmcMessages:probeMessages}));
 if(exerciseLegacyBackupPipe){
  const interrupted={installationId:settings.id,fromVersion:baselineProduct.version,targetVersion:'2.0.0.9',stage:'preparing',at:new Date().toISOString()};
  fs.writeFileSync(path.join(data,'install-operation.json'),JSON.stringify(interrupted));
 }
 const containersBefore=docker(['ps','--filter',`label=com.docker.compose.project=smartthinkingpro-${settings.id}`,'--format','{{.ID}}']).split(/\s+/).sort();
 // Execute the exact preflight script and metadata embedded into the new EXE.
 const preflight=execFileSync(path.join(payload,'runtime/node.exe'),[path.join(payload,'runtime/update-policy.cjs'),app,path.join(payload,'product.json')],{windowsHide:true,stdio:'pipe',encoding:'utf8',timeout:900000});
 if(exerciseLegacyBackupPipe){
  assert(preflight.includes('Legacy backup was independently verified before file replacement.'),'LEGACY_PIPE_RECOVERY_NOT_EXERCISED');
  checks.push('interrupted 2.0.0.9 journal and large legacy backup pipe failure recovered before replacement');
 }
 checks.push(baselineProduct.version+' preflight and complete pre-update backup');
 fs.cpSync(payload,app,{recursive:true});cli(['initialize',data]);start();await ready();checks.push(baselineHash===product.schemaHash?'new server ready with unchanged database schema':'new server ready after the verified schema migration');
 const newDep=createRequire(path.join(app,'releases',product.version,'server/package.json')),db=new(newDep('@prisma/client').PrismaClient)({datasources:{db:{url}},log:[]});
 try{
  await waitTestDatabase(db);
  assert.deepEqual(await db.user.findUnique({where:{id:user.id}}),user);
  const updated=await db.template.findUnique({where:{id:template.id}});assert.equal(updated.counterSourceKey,template.counterSourceKey??template.templateId);if(!Object.hasOwn(template,'counterSourceKey'))delete updated.counterSourceKey;assert.deepEqual(updated,template);
  assert.deepEqual(await db.machine.findUnique({where:{id:machine.id}}),machine);assert.deepEqual(await db.productionLog.findUnique({where:{id:production.id}}),production);
  if(pmcProbe){const updatedProbe=await db.template.findUnique({where:{id:pmcProbe.id}});assert.deepEqual(updatedProbe.pmcMessages,probeMessages);assert.equal(updatedProbe.counterSourceKey,pmcProbe.counterSourceKey??pmcProbe.templateId);checks.push('existing empty PMC template imports all 5 file messages after update while retaining UUID and source key');}
  if(fs.existsSync(path.join(app,'releases',product.version,'server/dist/auth/companyRegistration.js'))){
   const initial=newDep('./dist/auth/companyRegistration.js').INITIAL_OPERATOR_CODE;
   const nextCode=await db.globalSetting.findUnique({where:{key:'registration.operatorCode'}});
   assert.equal(nextCode.value,originalCompanyCode&&!originalCompanyCode.updatedBy&&/^[a-f0-9]{16}$/.test(originalCompanyCode.value)?initial:originalCompanyCode.value);
   checks.push('untouched initial legacy company code recovered with HQ-only accounts; existing custom code preserved otherwise');
  }
  assert.equal(await db.templateFileOperation.count(),0);checks.push('all account/password/template/machine/production fields preserved; legacy counter prefix retained');
 }finally{await db.$disconnect();}
 const base=`http://127.0.0.1:${settings.ports.web}`;
 const legacyRefresh=await fetch(base+'/api/auth/refresh',{method:'POST',headers:{Cookie:'refresh_token='+encodeURIComponent(legacyToken)}});assert.equal(legacyRefresh.status,200);assert.equal((await legacyRefresh.json()).data.rememberMe,true);checks.push('pre-update persistent refresh token remains valid after update');
 for(const page of ['/','/settings','/health'])assert.equal((await fetch(base+page)).status,200);
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(login.status,200);assert.equal((await login.json()).data.user.id,user.id);checks.push('existing HQ account logs in; web/settings/health available');
 assert.equal(fs.readFileSync(path.join(data,'files','retain.txt'),'utf8'),'existing-customer-file');assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data,'templates','keep.json'))),{preserve:true});
 const settingsNow=JSON.parse(fs.readFileSync(path.join(data,'installation.json')));assert.equal(settingsNow.id,settings.id);assert.deepEqual(settingsNow.ports,settings.ports);assert(!Object.hasOwn(settingsNow,'hqRegistrationCode'));
 const beforeMarker=JSON.parse(fs.readFileSync(path.join(data,'schema.json')));assert.equal(beforeMarker.hash,product.schemaHash);checks.push('files/settings/ports/installation ID preserved; legacy plaintext HQ code absent');
 cli(['stop']);active=false;start();await ready();assert.equal(JSON.parse(fs.readFileSync(path.join(data,'schema.json'))).hash,product.schemaHash);cli(['stop']);active=false;checks.push('updated service stops/restarts without applying migration twice');
 const backups=fs.readdirSync(path.join(data,'backups')).map(name=>path.join(data,'backups',name)).filter(f=>fs.existsSync(path.join(f,'complete.json'))&&fs.existsSync(path.join(f,'database.dump')));
 assert(backups.length>=(baselineHash===product.schemaHash?1:2));const oldBackup=backups.find(f=>JSON.parse(fs.readFileSync(path.join(f,'schema.json'))).hash===baselineHash);assert(oldBackup);
 const container=docker(['ps','--filter',`label=com.docker.compose.project=smartthinkingpro-${settings.id}`,'--filter','label=com.docker.compose.service=database','--format','{{.ID}}']);assert(/^[a-f0-9]{12,64}$/.test(container));
 docker(['exec',container,'createdb','-U','smartthinkingpro','stp_restore_verification']);
 execFileSync('docker.exe',['exec','-i',container,'pg_restore','-U','smartthinkingpro','--exit-on-error','--no-owner','-d','stp_restore_verification'],{input:fs.readFileSync(path.join(oldBackup,'database.dump')),windowsHide:true,stdio:['pipe','pipe','pipe'],timeout:120000});
 const restoredUrl=new URL(url);restoredUrl.pathname='/stp_restore_verification';const restored=new(oldDep('@prisma/client').PrismaClient)({datasources:{db:{url:restoredUrl.toString()}},log:[]});
 try{assert.deepEqual(await restored.user.findUnique({where:{id:user.id}}),user);assert.deepEqual(await restored.template.findUnique({where:{id:template.id}}),template);assert.deepEqual(await restored.machine.findUnique({where:{id:machine.id}}),machine);assert.deepEqual(await restored.productionLog.findUnique({where:{id:production.id}}),production);assert.equal((await restored.$queryRawUnsafe("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='templates' AND column_name='counter_source_key'"))[0].n,Object.hasOwn(template,'counterSourceKey')?1:0);}finally{await restored.$disconnect();}
 checks.push('actual pg_restore into an independent database restores complete pre-update schema and original data');
 const containersAfter=docker(['ps','--filter',`label=com.docker.compose.project=smartthinkingpro-${settings.id}`,'--format','{{.ID}}']).split(/\s+/).sort();assert.deepEqual(containersAfter,containersBefore);
 const current=docker(['ps','--format','{{.ID}}']).split(/\s+/);assert(original.every(id=>current.includes(id)));checks.push('existing development containers and fixture container IDs unchanged');
 const report={success:true,version:product.version,previousVersion:baselineProduct.version,sourceCommit:product.sourceCommit,legacyBackupPipeVerified:exerciseLegacyBackupPipe,checks,actualExeWizardVerified:false,physicalCncContacted:false,rebootVerified:false};fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(error => {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'failure.json'), JSON.stringify({ checks, error: String(error.message).slice(0, 1500) }, null, 2));
  console.error('Update verification failed; see ' + path.join(folder, 'failure.json'));
  process.exitCode = 1;
}).finally(() => {
  if (active) {
    try { cli(['stop']); } catch { daemon?.kill(); }
  }
  try {
    if (fs.existsSync(folder)) cleanUpdateFixture(root, folder, docker);
  } catch (error) {
    fs.writeFileSync(path.join(folder, 'cleanup-error.log'), String(error.message));
    console.error('Update fixture cleanup failed; see ' + path.join(folder, 'cleanup-error.log'));
    process.exitCode = 1;
  }
});
