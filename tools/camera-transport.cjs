// Explicit camera transport setup. Private credentials remain under ignored agent-runtime.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'agent-runtime/camera'),settingsFile=path.join(dir,'transport.json');
const mediaName='star-webcnc-camera-pilot-media-1',turnName='star-webcnc-camera-pilot-turn-1';
function run(file,args,env=process.env){try{return execFileSync(file,args,{cwd:root,env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:180000}).trim()}catch{throw new Error(`${path.basename(file)} operation failed; inspect private local service logs`);}}
const inspect=name=>JSON.parse(run('docker.exe',['inspect',name]))[0];
function read(){try{return JSON.parse(fs.readFileSync(settingsFile,'utf8'))}catch{return {mode:'hls'}}}
(async()=>{
 const action=process.argv[2];
 if(action==='mode'){
  const mode=process.argv[3];if(!['webrtc','hls','legacy'].includes(mode))throw new Error('Use webrtc, hls or legacy');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(settingsFile,JSON.stringify({...read(),mode},null,2));console.log(`Camera mode: ${mode}`);return;
 }
 if(action==='ensure'){
  if(read().mode!=='webrtc'||!fs.existsSync(path.join(dir,'turnserver.conf')))return;
  if(!inspect(turnName).State.Running)run('docker.exe',['start',turnName]);return;
 }
 if(action!=='apply')throw new Error('Use apply, ensure or mode');
 fs.mkdirSync(dir,{recursive:true});
 const before=inspect(mediaName),source=before.Config.Env.find(v=>v.startsWith('MTX_PATHS_CAMERA60RAW_SOURCE='));
 if(!source)throw new Error('Existing camera source required');
 const dns=JSON.parse(run('tailscale.exe',['status','--json'])).Self.DNSName.replace(/\.$/,'');
 const funnel=JSON.parse(run('tailscale.exe',['funnel','status','--json']));
 const prior=funnel.TCP?.['10000'];
 if(prior&&prior.TCPForward!=='127.0.0.1:3478')throw new Error('Funnel port 10000 already belongs to another service');
 if(!fs.existsSync(path.join(dir,'funnel-before.json')))fs.writeFileSync(path.join(dir,'funnel-before.json'),JSON.stringify(funnel,null,2));
 const secret=read().turnSecret||randomBytes(32).toString('hex');
 const env={...process.env,CAMERA_PILOT_RTSP_URL:source.slice(source.indexOf('=')+1),CAMERA_TURN_CONFIG:path.join(dir,'turnserver.conf').replaceAll('\\','/')};
 const compose=['compose','-p','star-webcnc-camera-pilot','-f','docker/docker-compose.camera-pilot.yml'];
 run('docker.exe',[...compose,'up','-d','media'],env);
 const addresses=Object.values(inspect(mediaName).NetworkSettings.Networks).map(n=>n.IPAddress).filter(Boolean);
 if(addresses.length!==1||!/^172\.\d+\.\d+\.\d+$/.test(addresses[0]))throw new Error('Review camera Docker network address');
 const config=['listening-port=3478','listening-ip=0.0.0.0','realm=smart-thinking-pro','fingerprint','use-auth-secret',`static-auth-secret=${secret}`,
  'no-tls','no-dtls','no-udp','no-tcp-relay','no-multicast-peers','no-cli','no-rfc5780','no-stun-backward-compatibility',
  'min-port=20000','max-port=20100','total-quota=32','user-quota=8','max-bps=1000000','bps-capacity=10000000',
  'denied-peer-ip=0.0.0.0-255.255.255.255',`allowed-peer-ip=${addresses[0]}`,'denied-peer-ip=::/0','log-file=stdout','simple-log'];
 fs.writeFileSync(path.join(dir,'turnserver.conf'),config.join('\n')+'\n');
 run('docker.exe',[...compose,'--profile','webrtc','up','-d','turn'],env);
 // A bind-mounted configuration change alone does not restart Coturn.
 run('docker.exe',['restart',turnName]);
 run('tailscale.exe',['funnel','--bg','--yes','--tls-terminated-tcp=10000','tcp://127.0.0.1:3478']);
 fs.writeFileSync(settingsFile,JSON.stringify({...read(),mode:'hls',turnUrl:`turns:${dns}:10000?transport=tcp`,turnSecret:secret},null,2));
 console.log('Camera relay prepared; playback stays in HLS until explicitly enabled.');
})().catch(e=>{console.error(e.message);process.exitCode=1});
