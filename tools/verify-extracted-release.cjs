// Verifies a fresh runtime extracted from the actual generated EXE, with isolated ports/data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{createRequire}=require('node:module'),{execFileSync,spawn}=require('node:child_process');
const {waitTestDatabase}=require('./wait-test-database.cjs');
const {readReleaseCredentials,assertPublicPayload}=require('./hq-registration.cjs');
const root=path.resolve(__dirname,'..'),payload=path.resolve(process.argv[2]),folder=path.join(root,'output/exe-install-smoke',crypto.randomUUID()),app=path.join(folder,'Program With Spaces'),data=path.join(folder,'Data With Spaces');let settings,child,active=false;const checks=[];
const cli=args=>execFileSync(path.join(app,'runtime/node.exe'),[path.join(app,'runtime/manage.cjs'),...args],{windowsHide:true,stdio:'pipe',timeout:240000});
async function main(){
 const credentials=readReleaseCredentials(root),product=JSON.parse(fs.readFileSync(path.join(payload,'product.json')));
 assert.match(product.hqRegistrationCodeHash || '', /^[a-f0-9]{64}$/, 'EXTRACTED_HQ_VERIFIER_MISSING');
 const filesScanned=assertPublicPayload(payload,credentials,product.hqRegistrationCodeHash);
 checks.push('actual EXE extraction excludes private files and credential plaintext ('+filesScanned+' files)');
 fs.mkdirSync(folder,{recursive:true});fs.cpSync(payload,app,{recursive:true});
 cli(['initialize',data]);settings=JSON.parse(fs.readFileSync(path.join(data,'installation.json')));settings.ports=await require(path.join(app,'runtime/deployment.cjs')).selectPorts(17700,10);fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify(settings));cli(['initialize',data]);
 const fd=fs.openSync(path.join(folder,'daemon.log'),'a');child=spawn(path.join(app,'runtime/node.exe'),[path.join(app,'runtime/manage.cjs'),'run'],{cwd:app,windowsHide:true,stdio:['ignore',fd,fd]});child.unref();fs.closeSync(fd);active=true;
 const base=`http://127.0.0.1:${settings.ports.web}`;let ready=false;
 for(let n=0;n<150;n++){try{const h=await(await fetch(base+'/health',{signal:AbortSignal.timeout(1500)})).json();if(h.status==='ok'&&h.installationId===settings.id&&h.services.mqtt&&h.services.redis){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}assert(ready,'EXTRACTED_SERVER_NOT_READY');checks.push('actual EXE extracted runtime: Health/DB/Redis/MQTT ready');
 const dep=createRequire(path.join(app,'releases',product.version,'server/package.json')),db=new(dep('@prisma/client').PrismaClient)({datasources:{db:{url:`postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro`}},log:[]});
 try{assert.deepEqual(await Promise.all([db.user.count(),db.template.count(),db.machine.count(),db.auditLog.count()]),[0,0,0,0]);}finally{await db.$disconnect();}
 assert.equal(fs.readdirSync(path.join(data,'templates')).length,0);checks.push('initial customer accounts/machines/templates/history empty');
 for(const page of ['/','/settings','/login'])assert.equal((await fetch(base+page)).status,200);
 const username='exe_'+crypto.randomBytes(4).toString('hex'),password=crypto.randomBytes(20).toString('hex'),post=(route,body)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const register=await post('/api/auth/register',{username,displayName:'실제 EXE 검증',password,registrationCode:credentials.code});assert.equal(register.status,201);assert.equal((await register.json()).data.role,'HQ_ENGINEER');
 const login=await post('/api/auth/login',{username,password});assert.equal(login.status,200);assert((await login.json()).data.accessToken);checks.push('12-character HQ registration and login succeed; web/login/settings served');

 const sessionCookie=login.headers.get('set-cookie')?.split(';')[0];assert(sessionCookie);
 const refreshed=await Promise.all(Array.from({length:4},()=>fetch(base+'/api/auth/refresh',{method:'POST',headers:{Cookie:sessionCookie}})));
 assert(refreshed.every(r=>r.status===200));const cookies=refreshed.map(r=>r.headers.get('set-cookie')?.split(';')[0]);assert.equal(new Set(cookies).size,1);checks.push('packaged server returns the same refresh cookie to 4 concurrent requests');
 const secondLogin=await post('/api/auth/login',{username,password});const bearer=(await secondLogin.json()).data.accessToken;
 const authRequest=(token,method,route,body)=>fetch(base+route,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});
 const initial=dep('./dist/auth/companyRegistration.js').INITIAL_OPERATOR_CODE;
 const worker='first_'+crypto.randomBytes(4).toString('hex');
 assert.equal((await post('/api/auth/register',{username:worker,displayName:'최초 업체 사용자',password,registrationCode:initial})).status,201);
 const workerLogin=await(await post('/api/auth/login',{username:worker,password})).json();const workerToken=workerLogin.data.accessToken;
 assert.equal((await authRequest(bearer,'GET','/api/settings/registration-codes')).status,403);
 assert.equal((await authRequest(workerToken,'GET','/api/settings/registration-codes')).status,403);
 const ownerDb=new(dep('@prisma/client').PrismaClient)({datasources:{db:{url:`postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro`}},log:[]});
 try{
  const owner=await ownerDb.user.findUnique({where:{username:worker}});assert.equal(owner.role,'USER');
  assert.equal((await authRequest(bearer,'PUT','/api/users/representative',{userId:owner.id})).status,200);
  const ownerCode=await(await authRequest(workerToken,'GET','/api/settings/registration-codes')).json();assert.equal(ownerCode.data.initialCodeInUse,true);
  const changed='company-'+crypto.randomBytes(8).toString('hex');
  assert.equal((await authRequest(workerToken,'PUT','/api/settings/registration-codes',{operatorCode:changed})).status,200);
  assert.equal((await post('/api/auth/register',{username:worker+'_old',displayName:'이전 코드 차단',password,registrationCode:initial})).status,400);
  assert.equal((await post('/api/auth/register',{username:worker+'_new',displayName:'변경 코드 가입',password,registrationCode:changed})).status,201);
  const logs=await ownerDb.auditLog.findMany({where:{action:'users.registration_code_change'}});assert(logs.length);assert(!JSON.stringify(logs).includes(changed));
  checks.push('fixed initial code signup, HQ representative designation, representative-only code change, old code rejection, audit without code values');
 }finally{await ownerDb.$disconnect();}
 const setup=await(await fetch(base+'/api/settings/installation',{headers:{Authorization:'Bearer '+bearer}})).json();assert.equal(setup.data.cloudflareInstalled,true);assert.equal(setup.data.cloudflareEnabled,false);assert.equal(setup.data.cloudflareTokenSet,false);
 const policy=JSON.parse(fs.readFileSync(path.join(app,'cloudflare-runtime.json')));assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(app,'runtime/cloudflared.exe'))).digest('hex'),policy.sha256);
 assert(fs.readFileSync(path.join(app,'runtime/CLOUDFLARE-LICENSE.txt'),'utf8').length>100);checks.push('Cloudflare connector and license included; disabled by default with no bundled tunnel credential');
 const fake='A'.repeat(64);const saved=await fetch(base+'/api/settings/installation',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify({cloudflareEnabled:false,cloudflareHostname:'verification.example.com',cloudflareToken:fake})});assert.equal(saved.status,200);assert(!(await saved.text()).includes(fake));
 assert.equal(fs.readFileSync(path.join(data,'network/cloudflare-token'),'utf8'),fake);assert(!fs.readFileSync(path.join(data,'installation.json'),'utf8').includes(fake));
 const auditDb=new(dep('@prisma/client').PrismaClient)({datasources:{db:{url:`postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro`}},log:[]});try{const audit=await auditDb.auditLog.findFirst({where:{action:'installation.configure'},orderBy:{createdAt:'desc'}});assert(audit);assert(!JSON.stringify(audit.params).includes(fake));assert.equal(audit.params.cloudflareTokenUpdated,true);}finally{await auditDb.$disconnect();}
 checks.push('HQ token save works in actual packaged API; credential absent from response/settings/audit and no tunnel published');
 if(require(path.join(app,'runtime/update-policy.cjs')).compareVersions(product.version,'2.0.0.8')>=0){
  const templateId='PMC-FILE-IMPORT-PROBE',messages=Array.from({length:5},(_,n)=>({id:'probe-'+n,pmcAddr:'R1.'+n,message:'파일 메시지 '+n}));
  const fixtureTemplate={templateId,version:'1',name:'isolated PMC import',description:'',cncType:'FANUC',seriesName:'probe',systemInfo:{},axisConfig:{},pmcMap:{},interlockConfig:{},interlockModules:{},remoteControlInterlock:{},virtualPanel:{},panelLayout:[],topBarInterlock:{},offsetConfig:null,counterConfig:null,toolLifeConfig:null,schedulerConfig:{},pmcMessages:messages,capabilities:{},extraPmcAddrs:[]};
  const file=path.join(data,'templates',templateId+'.json');fs.writeFileSync(file,JSON.stringify(fixtureTemplate));
  async function restart(){cli(['stop']);active=false;if(child&&child.exitCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('PMC_STOP_TIMEOUT')),15000);child.once('exit',()=>{clearTimeout(timer);resolve();});});const log=fs.openSync(path.join(folder,'restart.log'),'a');child=spawn(path.join(app,'runtime/node.exe'),[path.join(app,'runtime/manage.cjs'),'run'],{cwd:app,windowsHide:true,stdio:['ignore',log,log]});child.unref();fs.closeSync(log);active=true;for(let n=0;n<150;n++){try{const h=await(await fetch(base+'/health',{signal:AbortSignal.timeout(1500)})).json();if(h.status==='ok'&&h.installationId===settings.id&&h.services.redis&&h.services.mqtt)return;}catch{}await new Promise(r=>setTimeout(r,1000));}throw Error('PMC_RESTART_TIMEOUT');}
  await restart();
  const probeDb=new(dep('@prisma/client').PrismaClient)({datasources:{db:{url:`postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro`}},log:[]});
  try{
   const readiness=await waitTestDatabase(probeDb);checks.push('independent host DB SQL connection ready; retries='+readiness.retries);
   let saved=await probeDb.template.findUnique({where:{templateId}});assert(saved);assert.deepEqual(saved.pmcMessages,[]);
   const id=saved.id;delete fixtureTemplate.pmcMessages;fs.writeFileSync(file,JSON.stringify(fixtureTemplate));await restart();
   saved=await probeDb.template.findUnique({where:{templateId}});assert.equal(saved.id,id);assert.deepEqual(saved.pmcMessages,[]);
   const code=await probeDb.globalSetting.findUnique({where:{key:'registration.operatorCode'}});assert.notEqual(code.value,initial);
   checks.push('packaged server restart imports the template file and ignores a legacy pmcMessages list (CNC messages are read directly); UUID and changed company code survive restart');
  }finally{await probeDb.$disconnect();}
 }
 assert(!Object.hasOwn(settings,'hqRegistrationCode'));assert(!fs.readFileSync(path.join(data,'initial-registration.txt'),'utf8').includes('installation-specific code:'));
 const report={success:true,version:product.version,sourceCommit:product.sourceCommit,checks,fromActualExe:true,windowsWizardVerified:false,physicalCncContacted:false,rebootVerified:false};fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(e=>{fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'failure.json'),JSON.stringify({checks,error:String(e.message).slice(0,1000)},null,2));console.error('EXE runtime verification failed: '+folder);process.exitCode=1;}).finally(()=>{if(active){try{cli(['stop']);}catch{child?.kill();}}if(settings){const ids=execFileSync('docker.exe',['ps','--filter',`label=com.docker.compose.project=smartthinkingpro-${settings.id}`,'--format','{{.ID}}'],{encoding:'utf8',windowsHide:true}).trim().split(/\s+/).filter(Boolean);if(ids.length)execFileSync('docker.exe',['stop','--time','20',...ids],{windowsHide:true,stdio:'ignore',timeout:120000});}});
