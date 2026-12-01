// Explicit, local-only synthetic camera test. No CNC commands and no credentials in the page.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),runtime=path.join(root,'agent-runtime/startup/camera-check');
process.loadEnvFile(path.join(root,'packages/server/.env'));
const {PrismaClient}=require('@prisma/client'),db=new PrismaClient();
const {generateAccessToken}=require('../packages/server/dist/auth/jwt');
const cameraId='cam-1775703291746';let child,timer,server,report={},stopping=false;
async function stop(){if(stopping)return;stopping=true;clearInterval(timer);child?.stdin.end();server?.close();await db.$disconnect();setTimeout(()=>process.exit(process.exitCode||0),1500).unref();}
(async()=>{
 fs.mkdirSync(runtime,{recursive:true});
 const paths=await (await fetch('http://127.0.0.1:9997/v3/paths/list')).json();
 if(paths.items?.some(p=>(p.name==='camera60raw'||p.name==='camera60')&&p.ready))throw new Error('Synthetic test requires the physical camera and published stream to be offline');
 const user=await db.user.findFirst({where:{isActive:true,isApproved:true,deletedAt:null,mustChangePassword:false,role:'USER'}});
 if(!user)throw new Error('An existing monitoring account is required for this read-only test');
 const token=generateAccessToken({userId:user.id,username:user.username,role:user.role,authVersion:user.authVersion});
 const entry=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{CameraStream}from'./packages/web/src/components/CameraStream';
 const Native=window.RTCPeerConnection;const peers=[];window.RTCPeerConnection=class extends Native{constructor(c){super(c);peers.push(this)}};
 const camera={id:'${cameraId}',name:'SYNTHETIC TEST CAMERA',enabled:true,ipAddress:'TEST VIDEO',rtspPort:554,streamPath:'',username:'',password:''};
 function App(){const[count,setCount]=useState(0);return <><h1>SYNTHETIC CAMERA TEST — NO PHYSICAL CAMERA</h1><button onClick={()=>setCount(3)}>Start 3 viewers</button><button onClick={()=>setCount(0)}>Stop all viewers</button><p id="metrics">Waiting</p><div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',height:300}}>{Array.from({length:count},(_,i)=><CameraStream key={i} camera={camera} className="w-full h-full"/>)}</div></>};createRoot(document.getElementById('root')).render(<App/>);
 const samples=[];setInterval(async()=>{const viewers=[...document.querySelectorAll('[data-camera-protocol]')].map(e=>{const rtc=e.dataset.cameraProtocol==='webrtc';const v=e.querySelector(rtc?'video[aria-label$="실시간"]':'video');let age=null;if(v?.videoWidth){const c=document.createElement('canvas');c.width=1280;c.height=32;const x=c.getContext('2d');x.drawImage(v,0,90,1280,32,0,0,1280,32);const p=x.getImageData(0,0,1280,32).data;let t=0;for(let b=0;b<42;b++)if(p[(16*1280+b*28+14)*4]>128)t+=2**b;const delta=Date.now()-t;if(delta>=0&&delta<60000){age=delta;samples.push(delta);if(samples.length>600)samples.shift()}}return{protocol:e.dataset.cameraProtocol,width:v?.videoWidth,height:v?.videoHeight,ageMs:age}});
 const sorted=samples.slice().sort((a,b)=>a-b),connections=[];for(const pc of peers.filter(p=>p.connectionState!=='closed')){const stats=await pc.getStats();let selected;stats.forEach(s=>{if(s.type==='transport')selected=s.selectedCandidatePairId});const pair=stats.get(selected),candidate=pair&&stats.get(pair.localCandidateId);connections.push({state:pc.connectionState,candidateType:candidate?.candidateType,relayProtocol:candidate?.relayProtocol})}
 const result={viewers,connections,closedPeers:peers.filter(p=>p.connectionState==='closed').length,sampleCount:samples.length,medianMs:sorted[Math.floor(sorted.length*.5)]??null,p95Ms:sorted[Math.floor(sorted.length*.95)]??null};document.getElementById('metrics').textContent=JSON.stringify(result);fetch('/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(result)}).catch(()=>{});},1000);`;
 await require('esbuild').build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(runtime,'viewer.js'),bundle:true,platform:'browser',format:'esm',jsx:'automatic',define:{'import.meta.env.VITE_API_URL':'""'},plugins:[{name:'test-auth',setup(b){b.onResolve({filter:/\/stores\/authStore$/},a=>({path:a.path,namespace:'fake'}));b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export const useAuthStore={getState:()=>({accessToken:"local-test-proxy",testRole:null,logout:()=>{},setAccessToken:()=>{}})};',loader:'js'}));}}]});
 const html='<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body style="background:#111827;color:white;padding:20px"><div id="root"></div><script type="module" src="/viewer.js"></script></body></html>';
 server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  try{
   if(req.method==='GET'&&url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
   if(req.method==='GET'&&url.pathname==='/viewer.js'){res.setHeader('Content-Type','text/javascript');fs.createReadStream(path.join(runtime,'viewer.js')).pipe(res);return;}
   if(req.method==='GET'&&url.pathname==='/style.css'){const assets=path.join(root,'packages/web/dist/assets');const css=fs.readdirSync(assets).find(f=>f.endsWith('.css'));res.setHeader('Content-Type','text/css');fs.createReadStream(path.join(assets,css)).pipe(res);return;}
   if(url.pathname==='/report'){if(req.method==='POST'){let body='';for await(const chunk of req){body+=chunk;if(body.length>20000)throw new Error('size')}report=JSON.parse(body);fs.writeFileSync(path.join(runtime,'last-report.json'),JSON.stringify(report,null,2));}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(report));return;}
   if(req.method==='POST'&&url.pathname==='/stop-test'){res.end('stopping');void stop();return;}
   if(!new RegExp('^/api/camera/'+cameraId+'/(?:playback|hls/(?:session|[a-zA-Z0-9_.-]+)|rtc(?:/[a-f0-9-]+(?:/keepalive)?)?)$').test(url.pathname)){res.writeHead(404).end();return;}
   const parts=[];for await(const chunk of req)parts.push(chunk);
   const upstream=await fetch('http://127.0.0.1:3000'+req.url,{method:req.method,headers:{Authorization:'Bearer '+token,...(req.headers['content-type']?{'Content-Type':req.headers['content-type']}:{})},body:parts.length?Buffer.concat(parts):undefined,signal:AbortSignal.timeout(15000)});
   res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'application/octet-stream','Cache-Control':'no-store'});
   if(upstream.body){for await(const chunk of upstream.body){if(res.destroyed)break;res.write(Buffer.from(chunk));}}res.end();
  }catch{if(!res.headersSent)res.writeHead(502);res.end();}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18181,'127.0.0.1',()=>resolve());});
 fs.writeFileSync(path.join(runtime,'phase.txt'),'server ready');
 const filter="drawtext=fontfile=/tmp/camera-test-font.ttf:text='SYNTHETIC TEST - UTC %{gmtime}':x=40:y=20:fontsize=30:fontcolor=white:box=1:boxcolor=black";
 child=spawn('docker.exe',['exec','-i','star-webcnc-camera-pilot-media-1','ffmpeg','-hide_banner','-loglevel','error','-f','rawvideo','-pixel_format','yuv420p','-video_size','1280x720','-framerate','20','-i','pipe:0','-vf',filter,'-an','-c:v','libx264','-preset','veryfast','-tune','zerolatency','-profile:v','baseline','-g','20','-keyint_min','20','-sc_threshold','0','-threads','2','-crf','21','-maxrate','3000k','-bufsize','3000k','-t','600','-f','rtsp','-rtsp_transport','tcp','rtsp://127.0.0.1:8554/camera60'],{windowsHide:true,stdio:['pipe','ignore','pipe']});
 fs.appendFileSync(path.join(runtime,'phase.txt'),'\nsource spawned '+child.pid);child.on('error',e=>fs.appendFileSync(path.join(runtime,'source.log'),e.message));
 child.stderr.on('data',d=>fs.appendFileSync(path.join(runtime,'source.log'),d));child.stdin.on('error',()=>{});child.on('exit',(code)=>{clearInterval(timer);fs.appendFileSync(path.join(runtime,'phase.txt'),'\nsource exited '+code);console.log('Synthetic source stopped');});
 const size=1280*720,base=Buffer.alloc(size*1.5,128);base.fill(64,0,size);let frames=0;
 for(let y=180;y<650;y++)for(let x=40;x<1240;x++)base[y*1280+x]=40+Math.floor(x/80)*12;
 timer=setInterval(()=>{if(child.stdin.destroyed||child.stdin.writableLength>size*3)return;const frame=Buffer.from(base),time=Date.now();for(let bit=0;bit<42;bit++){const value=Math.floor(time/2**bit)%2?235:16;for(let y=90;y<122;y++)frame.fill(value,y*1280+bit*28,y*1280+(bit+1)*28);}const moving=40+(frames++*8)%1120;for(let y=240;y<620;y++)frame.fill(235,y*1280+moving,y*1280+moving+40);child.stdin.write(frame);},50);
 console.log('Local synthetic camera test ready: http://127.0.0.1:18181');
 setTimeout(()=>void stop(),600000).unref();process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
})().catch(()=>{console.error('Synthetic camera test failed; inspect private local logs');process.exitCode=1;void stop()});
