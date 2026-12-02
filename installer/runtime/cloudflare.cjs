// Installation-owned Cloudflare connector. Never changes a global Windows service or Funnel.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process'),{promisify}=require('node:util');
const {readJson,writeJson,available,selectPorts}=require('./deployment.cjs');
const exec=promisify(execFile);
const fields=['cloudflareEnabled','cloudflareHostname','cloudflareToken'];
function hostname(input){
 if(typeof input!=='string')throw Error('CLOUDFLARE_HOSTNAME_INVALID');
 const value=input.trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'');
 if(value.length>253||!value.includes('.')||/^\d+(\.\d+){3}$/.test(value)||!value.split('.').every(p=>/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(p))||/\.(local|localhost|internal)$/.test(value))throw Error('CLOUDFLARE_HOSTNAME_INVALID');
 return value;
}
const files=i=>({token:path.join(i.data,'network','cloudflare-token'),config:path.join(i.data,'network','cloudflared.yml'),pid:path.join(i.data,'network','cloudflare-process.json'),state:path.join(i.data,'network','cloudflare-status.json')});
function origins(i){return [`http://127.0.0.1:${i.settings.ports.web}`,i.settings.external?.enabled&&i.settings.external.url,i.settings.cloudflare?.enabled&&i.settings.cloudflare.url].filter(Boolean);}
async function prepare(i,changes){
 const previous=i.settings.cloudflare||{enabled:false},next={...previous};let token;
 if(changes.cloudflareHostname!==undefined){if(typeof changes.cloudflareHostname==='string'&&!changes.cloudflareHostname.trim()){delete next.hostname;delete next.url;}else next.hostname=hostname(changes.cloudflareHostname);}
 if(changes.cloudflareToken!==undefined){if(typeof changes.cloudflareToken!=='string')throw Error('CLOUDFLARE_TOKEN_INVALID');const value=changes.cloudflareToken.trim();if(value){if(value.length<32||value.length>16384||!/^[A-Za-z\d+/_=-]+$/.test(value))throw Error('CLOUDFLARE_TOKEN_INVALID');token=value;next.credentialRevision=crypto.randomBytes(8).toString('hex');}}
 if(changes.cloudflareEnabled!==undefined){if(typeof changes.cloudflareEnabled!=='boolean')throw Error('CLOUDFLARE_ENABLED_INVALID');next.enabled=changes.cloudflareEnabled;}
 if(next.hostname)next.url='https://'+hostname(next.hostname);
 if(next.enabled){if(!next.url)throw Error('CLOUDFLARE_HOSTNAME_REQUIRED');if(!token&&!fs.existsSync(files(i).token))throw Error('CLOUDFLARE_TOKEN_REQUIRED');if(!next.metricsPort)next.metricsPort=(await selectPorts(19000,1)).web;}
 return {next,token};
}
function save(i,plan){
 const f=files(i),marker=path.join(i.data,'installation.json'),before=fs.readFileSync(marker),oldToken=fs.existsSync(f.token)?fs.readFileSync(f.token):null;
 const backup=path.join(i.data,'backups','cloudflare-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'));fs.mkdirSync(backup,{recursive:true});fs.writeFileSync(path.join(backup,'installation.json'),before);if(oldToken)fs.writeFileSync(path.join(backup,'cloudflare-token'),oldToken,{mode:0o600});
 try{if(plan.token){fs.mkdirSync(path.dirname(f.token),{recursive:true});fs.writeFileSync(f.token+'.tmp',plan.token,{mode:0o600});fs.renameSync(f.token+'.tmp',f.token);}i.settings.cloudflare=plan.next;writeJson(marker,i.settings);}
 catch(error){if(oldToken)fs.writeFileSync(f.token,oldToken,{mode:0o600});else if(fs.existsSync(f.token))fs.unlinkSync(f.token);fs.writeFileSync(marker,before);i.settings=JSON.parse(before.toString('utf8'));throw Error('CLOUDFLARE_SETTINGS_WRITE_FAILED');}
}
function status(i,app=path.resolve(__dirname,'..')){
 const cfg=i.settings.cloudflare||{enabled:false},f=files(i);let state={};try{state=readJson(f.state);}catch{}
 const fresh=state.installationId===i.settings.id&&state.hostname===cfg.hostname&&state.credentialRevision===cfg.credentialRevision&&Date.now()-Date.parse(state.checkedAt)<30000;
 return {cloudflareEnabled:!!cfg.enabled,cloudflareHostname:cfg.hostname||'',cloudflareUrl:cfg.enabled?cfg.url:null,cloudflareTokenSet:fs.existsSync(f.token),cloudflareInstalled:fs.existsSync(path.join(app,'runtime','cloudflared.exe')),cloudflareConnected:!!(cfg.enabled&&fresh&&state.connected),cloudflareReady:!!(cfg.enabled&&fresh&&state.ready),cloudflareError:cfg.enabled?(fresh?state.errorCode||null:'CLOUDFLARE_STARTING'):null};
}
async function inspectProcess(pid){
 if(!Number.isInteger(pid)||pid<1)return null;
 const command=`Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`;
 const result=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:15000});return result.stdout.trim()?JSON.parse(result.stdout):null;
}
async function probe(url){try{return await fetch(url,{signal:AbortSignal.timeout(2000),cache:'no-store',headers:{'Cache-Control':'no-store'}});}catch{return null;}}
class Cloudflare{
 constructor(i,options={}){this.i=i;this.app=options.app||path.resolve(__dirname,'..');this.options=options;this.child=null;this.signature='';this.retryAt=0;this.failures=0;}
 record(connected,ready,errorCode){const cfg=this.i.settings.cloudflare||{};try{writeJson(files(this.i).state,{installationId:this.i.settings.id,hostname:cfg.hostname,credentialRevision:cfg.credentialRevision,connected,ready,errorCode,checkedAt:new Date().toISOString()});}catch{return 'CLOUDFLARE_STATUS_WRITE_FAILED';}return errorCode;}
 async stop(){
  const f=files(this.i);if(this.child){const child=this.child;this.child=null;child.kill();await new Promise((resolve,reject)=>{if(child.exitCode!==null||child.signalCode!==null)return resolve();const timer=setTimeout(()=>reject(Error('CLOUDFLARE_STOP_TIMEOUT')),10000);child.once('exit',()=>{clearTimeout(timer);resolve();});});}
  if(fs.existsSync(f.pid)){
   const saved=readJson(f.pid),current=await(this.options.inspectProcess||inspectProcess)(saved.pid),exe=path.join(this.app,'runtime','cloudflared.exe');
   if(current){if(saved.installationId!==this.i.settings.id||path.resolve(current.ExecutablePath||'').toLowerCase()!==path.resolve(exe).toLowerCase()||!current.CommandLine?.includes(f.token)||!current.CommandLine?.includes('127.0.0.1:'+saved.metricsPort))throw Error('CLOUDFLARE_PROCESS_OWNERSHIP_MISMATCH');(this.options.kill||process.kill)(saved.pid);}
   fs.unlinkSync(f.pid);
  }
 }
 async ensure(){
  const cfg=this.i.settings.cloudflare||{enabled:false},now=(this.options.now||Date.now)(),signature=JSON.stringify(cfg);
  try{
   if(signature!==this.signature){await this.stop();this.signature=signature;this.retryAt=0;this.failures=0;}
   if(!cfg.enabled)return null;
   const f=files(this.i),exe=path.join(this.app,'runtime','cloudflared.exe');
   hostname(cfg.hostname);if(!Number.isInteger(cfg.metricsPort)||cfg.metricsPort<1024||cfg.metricsPort>65535)throw Error('CLOUDFLARE_METRICS_PORT_INVALID');
   if(!this.child){
    if(now<this.retryAt)return this.record(false,false,'CLOUDFLARE_RETRY_PENDING');
    await this.stop();if(!fs.existsSync(exe))throw Error('CLOUDFLARE_NOT_INSTALLED');if(!fs.existsSync(f.token))throw Error('CLOUDFLARE_TOKEN_REQUIRED');
    const policy=readJson(path.join(this.app,'cloudflare-runtime.json'));if(crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex')!==policy.sha256)throw Error('CLOUDFLARE_BINARY_MISMATCH');
    if(!await(this.options.available||available)(cfg.metricsPort))throw Error('CLOUDFLARE_METRICS_PORT_IN_USE');
    fs.mkdirSync(path.dirname(f.config),{recursive:true});fs.writeFileSync(f.config,'# This installation uses a remotely managed tunnel.\n');
    const args=['--config',f.config,'tunnel','--no-autoupdate','--metrics','127.0.0.1:'+cfg.metricsPort,'run','--token-file',f.token];
    const child=(this.options.spawn||spawn)(exe,args,{windowsHide:true,stdio:'ignore',env:{...process.env,TUNNEL_TOKEN:'',TUNNEL_TOKEN_FILE:f.token}});this.child=child;
    const exited=()=>{if(this.child!==child)return;this.child=null;this.failures++;this.retryAt=(this.options.now||Date.now)()+Math.min(60000,5000*2**Math.min(this.failures-1,4));this.record(false,false,'CLOUDFLARE_PROCESS_EXITED');};child.once('error',exited);child.once('exit',exited);
    if(child.pid)writeJson(f.pid,{pid:child.pid,metricsPort:cfg.metricsPort,installationId:this.i.settings.id});
   }
   const ready=await(this.options.probe||probe)('http://127.0.0.1:'+cfg.metricsPort+'/ready');
   if(!ready?.ok)return this.record(false,false,'CLOUDFLARE_CONNECTING');
   const health=await(this.options.probe||probe)(cfg.url+'/health?connectorCheck='+crypto.randomBytes(8).toString('hex'));let body;try{body=await health?.json();}catch{}
   const verified=health?.ok&&body?.status==='ok'&&body.installationId===this.i.settings.id&&body.services?.redis&&body.services?.mqtt;
   if(verified)this.failures=0;
   return this.record(true,!!verified,verified?null:'CLOUDFLARE_ORIGIN_NOT_VERIFIED');
  }catch(error){this.retryAt=now+15000;return this.record(false,false,/^CLOUDFLARE_[A-Z_]+$/.test(error.message)?error.message:'CLOUDFLARE_CONNECTION_FAILED');}
 }
}
module.exports={fields,hostname,files,origins,prepare,save,status,Cloudflare};
