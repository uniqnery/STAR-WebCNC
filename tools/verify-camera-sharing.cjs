// Two disposable MediaMTX containers, synthetic video, mocked DB. No physical CNC/camera.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const{execFileSync}=require('node:child_process'),{randomBytes,randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..'),suffix=randomBytes(5).toString('hex'),prefix='star-webcnc-sharing-test-'+suffix;
const folder=path.join(root,'output/camera-sharing',suffix);fs.mkdirSync(folder,{recursive:true});
const names={network:prefix,source:prefix+'-source',relay:prefix+'-relay'};const created=[];
const run=args=>execFileSync('docker.exe',args,{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:90000}).trim();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const model=require('../packages/server/dist/lib/cameraSources');
let api;const readers=[],streamControllers=[],viewers=[];
async function json(url){const response=await fetch(url,{signal:AbortSignal.timeout(4000)});if(!response.ok)throw Error('HTTP_'+response.status);return response.json()}
async function waitFor(url,check){for(let i=0;i<30;i++){try{const value=await json(url);if(check(value))return value}catch{}await delay(500)}throw Error('TEST_SERVICE_TIMEOUT')}
function launch(name,config,ports){
 const file=path.join(folder,name+'.json');fs.writeFileSync(file,JSON.stringify(config,null,2));
 const args=['run','-d','--name',name,'--label','star-webcnc.test=camera-sharing','--network',names.network,'--cpus',name===names.source?'0.5':'1.0','-v',file.replaceAll('\\','/')+':/mediamtx.yml:ro'];
 for(const port of ports)args.push('-p','127.0.0.1::'+port);
 args.push('bluenviron/mediamtx:1.21.3-ffmpeg');run(args);created.push(name);
 const detail=JSON.parse(run(['inspect',name]))[0];
 const mapped=Object.fromEntries(ports.map(port=>[port,Number(detail.NetworkSettings.Ports[port+'/tcp'][0].HostPort)]));
 return{address:detail.NetworkSettings.Networks[names.network].IPAddress,ports:mapped};
}
(async()=>{try{
 run(['network','create','--label','star-webcnc.test=camera-sharing',names.network]);created.push(names.network);
 const base={logLevel:'warn',api:true,apiAddress:':9997',rtsp:true,rtspAddress:':8554',rtspTransports:['tcp'],rtmp:false,srt:false,moq:false,
  authInternalUsers:[{user:'any',permissions:[{action:'api'},{action:'read'}]},{user:'any',ips:['127.0.0.1'],permissions:[{action:'publish'}]}]};
 const source=launch(names.source,{...base,paths:{physical:{source:'publisher'}}},[9997]);
 await waitFor('http://127.0.0.1:'+source.ports[9997]+'/v3/paths/list',()=>true);
 run(['exec','-d',names.source,'ffmpeg','-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc2=size=640x360:rate=20','-an','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-g','20','-threads','1','-f','rtsp','-rtsp_transport','tcp','rtsp://127.0.0.1:8554/physical']);
 await waitFor('http://127.0.0.1:'+source.ports[9997]+'/v3/paths/list',value=>value.items.some(p=>p.name==='physical'&&p.ready));
 const camera={id:'test-view-0',enabled:true,ipAddress:source.address,rtspPort:8554,streamPath:'/physical',username:'',password:'',width:320,fps:5};
 const cameras=Array.from({length:5},(_,i)=>({...camera,id:'test-view-'+i}));
 const relayConfig=require('../installer/runtime/media.cjs').configuration([], {ice:8189},model);
 relayConfig.logLevel='warn';relayConfig.authInternalUsers[0].permissions.push({action:'read',path:'~^cam-[a-f0-9]{16}$'});
 const relay=launch(names.relay,relayConfig,[9997,8554,8888,8889]);
 process.env.NODE_ENV='test';process.env.JWT_ACCESS_SECRET=randomBytes(32).toString('hex');process.env.CAMERA_SHARED='1';
 process.env.CAMERA_MEDIA_API_PORT=String(relay.ports[9997]);process.env.CAMERA_RTSP_PORT=String(relay.ports[8554]);process.env.CAMERA_HLS_PORT=String(relay.ports[8888]);process.env.CAMERA_WHEP_PORT=String(relay.ports[8889]);
 const user={id:'isolated-user',username:'test',role:'HQ_ENGINEER',isActive:true,isApproved:true,authVersion:0};
 require('../packages/server/dist/lib/prisma').prisma={user:{findUnique:async({where})=>({...user,id:where.id})},globalSetting:{findUnique:async()=>({value:JSON.stringify(cameras)})}};
 const express=require('express'),app=express();app.use(express.json());app.use('/api/camera',require('../packages/server/dist/routes/camera').default);
 api=http.createServer(app);await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
 const appUrl='http://127.0.0.1:'+api.address().port;
 const token=require('../packages/server/dist/auth/jwt').generateAccessToken({userId:user.id,username:user.username,role:user.role});
 const auth={Authorization:'Bearer '+token};
 // Simultaneous alias requests must create one raw input only.
 const playback=await Promise.all(cameras.map(async camera=>{const response=await fetch(appUrl+'/api/camera/'+camera.id+'/playback',{headers:auth});assert.equal(response.status,200);return response.json()}));
 assert.equal(playback.length,5);
 const ready=await waitFor('http://127.0.0.1:'+relay.ports[9997]+'/v3/paths/list',value=>value.items.some(p=>p.name===model.cameraSources(cameras,true)[0].path&&p.ready));
 assert.equal(ready.items.length,2);
 for(let n=0;n<cameras.length*2;n++){
  const i=n%cameras.length;
  const viewer=randomUUID(),controller=new AbortController();streamControllers.push(controller);
  const url=appUrl+'/api/camera/'+cameras[i].id+'/stream?viewer='+viewer+(i%2?'&thumb=1':'');
  const response=await fetch(url,{headers:auth,signal:controller.signal});assert.equal(response.status,200);
  const reader=response.body.getReader();readers.push(reader);let bytes=Buffer.alloc(0);
  for(let n=0;n<5&&!bytes.includes(Buffer.from([255,216,255]));n++){const chunk=await reader.read();assert(!chunk.done);bytes=Buffer.concat([bytes,Buffer.from(chunk.value)])}
  assert(bytes.includes(Buffer.from([255,216,255])),'JPEG_FRAME_REQUIRED');viewers.push({cameraId:cameras[i].id,viewer});
 }
 const raw=await json('http://127.0.0.1:'+source.ports[9997]+'/v3/paths/list');assert.equal(raw.items.find(p=>p.name==='physical').readers.length,1);
 const full=await(await fetch(appUrl+'/api/camera/test-view-0/status',{headers:auth})).json();assert.equal(full.data.subscriberCount,6);
 const thumb=await(await fetch(appUrl+'/api/camera/test-view-1/status?thumb=1',{headers:auth})).json();assert.equal(thumb.data.subscriberCount,4);
 const otherToken=require('../packages/server/dist/auth/jwt').generateAccessToken({userId:'other-user',username:'test',role:user.role});
 await fetch(appUrl+'/api/camera/test-view-0/stream/'+viewers[0].viewer,{method:'DELETE',headers:{Authorization:'Bearer '+otherToken}});
 assert.equal((await(await fetch(appUrl+'/api/camera/test-view-0/status',{headers:auth})).json()).data.subscriberCount,6);
 // Explicit disposal must release streams even while HTTP body readers still exist.
 for(const viewer of viewers){const response=await fetch(appUrl+'/api/camera/'+viewer.cameraId+'/stream/'+viewer.viewer,{method:'DELETE',headers:auth});assert.equal(response.status,204)}
 await Promise.allSettled(readers.map(reader=>reader.cancel()));streamControllers.forEach(controller=>controller.abort());
 await delay(4000);
 for(const camera of cameras){const response=await fetch(appUrl+'/api/camera/'+camera.id+'/status',{headers:auth});assert.equal((await response.json()).data.streaming,false)}
 const remaining=await json('http://127.0.0.1:'+source.ports[9997]+'/v3/paths/list');assert.equal(remaining.items.find(p=>p.name==='physical').readers.length,1);
 let expiredLease;
 if(process.argv.includes('--lease-timeout')){
  const viewer=randomUUID(),controller=new AbortController();streamControllers.push(controller);
  const response=await fetch(appUrl+'/api/camera/test-view-0/stream?thumb=1&viewer='+viewer,{headers:auth,signal:controller.signal});assert.equal(response.status,200);
  const reader=response.body.getReader();readers.push(reader);await reader.read();
  assert.equal((await fetch(appUrl+'/api/camera/test-view-0/stream/'+viewer+'/keepalive',{method:'POST',headers:auth})).status,204);
  const start=Date.now();console.log('Checking silent-viewer lease expiry (bounded 75 seconds)...');
  for(let i=0;i<38;i++){
   await delay(2000);const status=await(await fetch(appUrl+'/api/camera/test-view-0/status?thumb=1',{headers:auth})).json();
   if(!status.data.streaming){expiredLease=Date.now()-start;break}
  }
  assert(expiredLease>=45000&&expiredLease<76000,'LEASE_DID_NOT_EXPIRE');
  controller.abort();await reader.cancel().catch(()=>{});
 }
 const result={at:new Date().toISOString(),aliases:5,simulatedDevices:2,simultaneousJpegViewers:10,physicalInputReaders:1,relayPaths:2,sharedFullSubscribers:6,sharedThumbSubscribers:4,allViewerLeasesDisposed:true,otherUserCannotCloseViewer:true,expiredLeaseMs:expiredLease,physicalCncOrCameraAccess:false};
 fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{
 streamControllers.forEach(controller=>controller.abort());await Promise.allSettled(readers.map(reader=>reader.cancel()));
 if(api){api.closeAllConnections();await new Promise(resolve=>api.close(resolve))}
 for(const name of [names.relay,names.source])if(created.includes(name)){assert(/^star-webcnc-sharing-test-[a-f0-9]{10}-(source|relay)$/.test(name));try{run(['rm','-f',name])}catch{}}
 if(created.includes(names.network)){assert(/^star-webcnc-sharing-test-[a-f0-9]{10}$/.test(names.network));try{run(['network','rm',names.network])}catch{}}
}})().catch(error=>{console.error(error.message);process.exitCode=1});
