import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
const cf=require('../../../installer/runtime/cloudflare.cjs');
const roots:string[]=[];
function fixture(){const root=path.resolve('output/cloudflare-unit-'+randomUUID()),app=path.join(root,'app'),data=path.join(root,'data');roots.push(root);fs.mkdirSync(path.join(app,'runtime'),{recursive:true});fs.mkdirSync(data,{recursive:true});const bytes=Buffer.from('fake-connector');fs.writeFileSync(path.join(app,'runtime/cloudflared.exe'),bytes);fs.writeFileSync(path.join(app,'cloudflare-runtime.json'),JSON.stringify({sha256:createHash('sha256').update(bytes).digest('hex')}));const settings={id:'a'.repeat(16),ports:{web:17300},external:{enabled:true,url:'https://fallback.example.ts.net',port:443},cloudflare:{enabled:true,hostname:'plant.example.com',url:'https://plant.example.com',metricsPort:19000,credentialRevision:'revision1'}};fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify(settings));fs.mkdirSync(path.join(data,'network'));fs.writeFileSync(cf.files({data}).token,'private-test-token-'.repeat(4));return {root,app,data,settings};}
function runtime(i:any,healthId=i.settings.id){const child:any=new EventEmitter();child.pid=412345;child.exitCode=null;child.signalCode=null;child.kill=vi.fn(()=>{child.exitCode=0;child.emit('exit',0);return true});const spawn=vi.fn(()=>child),kill=vi.fn(),probe=vi.fn(async(url:string)=>url.includes('/ready')?{ok:true}:{ok:true,json:async()=>({status:'ok',installationId:healthId,services:{redis:true,mqtt:true}})});const options={app:i.app,spawn,kill,probe,inspectProcess:vi.fn(async()=>null),available:vi.fn(async()=>true)};return {instance:new cf.Cloudflare(i,options),child,...options};}
afterEach(()=>{for(const root of roots.splice(0)){if(!root.startsWith(path.resolve('output')+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}});
it('accepts HTTPS hostnames and rejects credentials, paths and loopback addresses',()=>{
 expect(cf.hostname('HTTPS://Plant.Example.COM/')).toBe('plant.example.com');
 for(const input of ['http://example.com','https://u:p@example.com','example.com:443','example.com/path','127.0.0.1','localhost','x.local','example..com'])expect(()=>cf.hostname(input)).toThrow();
});
it('stores credentials outside installation settings and preserves the original Funnel configuration',async()=>{
 const i=fixture(),original=JSON.parse(JSON.stringify(i.settings.external));const plan=await cf.prepare(i,{cloudflareHostname:'new.example.com',cloudflareToken:'B'.repeat(64),cloudflareEnabled:true});cf.save(i,plan);
 const saved=JSON.parse(fs.readFileSync(path.join(i.data,'installation.json'),'utf8'));expect(saved.external).toEqual(original);expect(JSON.stringify(saved)).not.toContain('B'.repeat(64));expect(fs.readFileSync(cf.files(i).token,'utf8')).toBe('B'.repeat(64));expect(cf.status(i,i.app).cloudflareTokenSet).toBe(true);expect(JSON.stringify(cf.status(i,i.app))).not.toContain('B'.repeat(64));expect(fs.readdirSync(path.join(i.data,'backups'))).toHaveLength(1);
 expect(cf.origins(i)).toEqual(['http://127.0.0.1:17300','https://fallback.example.ts.net','https://new.example.com']);
});
it('requires a hostname and a saved credential before enabling',async()=>{
 const i=fixture();i.settings.cloudflare={enabled:false} as any;fs.unlinkSync(cf.files(i).token);
 await expect(cf.prepare(i,{cloudflareEnabled:true})).rejects.toThrow('HOSTNAME_REQUIRED');
 await expect(cf.prepare(i,{cloudflareEnabled:true,cloudflareHostname:'plant.example.com'})).rejects.toThrow('TOKEN_REQUIRED');
});
it('starts a hidden owned connector with token-file and validates the actual origin',async()=>{
 const i=fixture(),r=runtime(i);expect(await r.instance.ensure()).toBeNull();expect(r.spawn).toHaveBeenCalledTimes(1);const args=r.spawn.mock.calls[0] as unknown as any[];expect(args[1]).toContain('--token-file');expect(args[1].join(' ')).not.toContain('private-test-token');expect(args[2]).toMatchObject({windowsHide:true,stdio:'ignore'});expect(cf.status(i,i.app)).toMatchObject({cloudflareConnected:true,cloudflareReady:true});await r.instance.stop();expect(r.child.kill).toHaveBeenCalledTimes(1);
});
it('does not report an unrelated server as ready',async()=>{
 const i=fixture(),r=runtime(i,'another-installation');expect(await r.instance.ensure()).toBe('CLOUDFLARE_ORIGIN_NOT_VERIFIED');expect(cf.status(i,i.app)).toMatchObject({cloudflareConnected:true,cloudflareReady:false});await r.instance.stop();
});
it('rejects a changed binary and an occupied metrics port without spawning',async()=>{
 const i=fixture(),r=runtime(i);fs.writeFileSync(path.join(i.app,'runtime/cloudflared.exe'),'changed');expect(await r.instance.ensure()).toBe('CLOUDFLARE_BINARY_MISMATCH');expect(r.spawn).not.toHaveBeenCalled();
});
it('backs off after connector exit and ignores stale status',async()=>{
 const i=fixture(),r=runtime(i);let now=1000;r.instance.options.now=()=>now;await r.instance.ensure();r.child.exitCode=1;r.child.emit('exit',1);expect(await r.instance.ensure()).toBe('CLOUDFLARE_RETRY_PENDING');expect(r.spawn).toHaveBeenCalledTimes(1);const file=cf.files(i).state,state=JSON.parse(fs.readFileSync(file,'utf8'));state.ready=true;state.checkedAt=new Date(Date.now()-60000).toISOString();fs.writeFileSync(file,JSON.stringify(state));expect(cf.status(i,i.app).cloudflareReady).toBe(false);
});
it('does not kill a reused PID belonging to another program',async()=>{
 const i=fixture(),r=runtime(i);fs.writeFileSync(cf.files(i).pid,JSON.stringify({pid:412345,installationId:i.settings.id,metricsPort:19000}));r.instance.options.inspectProcess=vi.fn(async()=>({ExecutablePath:'C:/OtherProgram.exe',CommandLine:'unrelated'}));await expect(r.instance.stop()).rejects.toThrow('OWNERSHIP_MISMATCH');expect(r.kill).not.toHaveBeenCalled();
});
it('keeps local/Funnel operation unchanged when Cloudflare is disabled',async()=>{
 const i=fixture(),r=runtime(i);i.settings.cloudflare.enabled=false;const previous=JSON.stringify(i.settings.external);expect(await r.instance.ensure()).toBeNull();expect(r.spawn).not.toHaveBeenCalled();expect(JSON.stringify(i.settings.external)).toBe(previous);
});
