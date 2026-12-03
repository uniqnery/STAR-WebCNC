import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const mock=vi.hoisted(()=>({account:vi.fn(),audit:vi.fn()}));
vi.mock('../src/lib/prisma',()=>({prisma:{user:{findUnique:mock.account,count:async()=>0},template:{count:async()=>0},machine:{count:async()=>0},auditLog:{create:mock.audit}}}));
import router from '../src/routes/installation';
import { generateAccessToken } from '../src/auth/jwt';
const root=path.resolve('output/cloudflare-api-'+randomUUID()),app=path.join(root,'app'),data=path.join(root,'data');
const account={id:'hq-test',username:'hq',role:'HQ_ENGINEER' as const,authVersion:0,isActive:true,isApproved:true};
let server:Server,base:string;
beforeAll(async()=>{
 fs.mkdirSync(app,{recursive:true});fs.mkdirSync(data,{recursive:true});fs.cpSync('installer/runtime',path.join(app,'runtime'),{recursive:true});
 fs.writeFileSync(path.join(app,'product.json'),JSON.stringify({version:'2.0.0.4'}));
 fs.writeFileSync(path.join(app,'runtime/network.cjs'),"module.exports={withLock:async(i,op)=>op(),inspect:async()=>{throw Error('isolated')},routeState:()=> 'empty'};");fs.writeFileSync(path.join(app,'runtime/ipc.cjs'),"module.exports={request:async()=>false};");
 fs.writeFileSync(path.join(app,'install.json'),JSON.stringify({data,version:'2.0.0.4',installationId:'a'.repeat(16)}));
 fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify({product:'SmartThinkingPro',id:'a'.repeat(16),installDirectory:app,ports:{web:17300},external:{enabled:true,url:'https://fallback.example.ts.net',port:443},cloudflare:{metricsPort:19312}}));
 vi.stubEnv('INSTALLATION_ROOT',app);const api=express();api.use(express.json(),router);server=createServer(api);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async()=>{server.closeIdleConnections();await new Promise<void>(r=>server.close(()=>r()));vi.unstubAllEnvs();if(!root.startsWith(path.resolve('output')+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});});
beforeEach(()=>{mock.account.mockResolvedValue(account);mock.audit.mockClear();mock.audit.mockResolvedValue({});});
const headers=()=>({'Content-Type':'application/json',Authorization:'Bearer '+generateAccessToken({userId:account.id,username:account.username,role:account.role})});
const put=(body:unknown)=>fetch(base,{method:'PUT',headers:headers(),body:JSON.stringify(body)});
it('rejects unknown connection modes and invalid relay modes before making runtime changes', async () => {
 expect((await put({connectionMode:'unknown'})).status).toBe(400);
 expect((await put({connectionMode:'local',cloudflareCamera:'unknown'})).status).toBe(400);
 expect((await put({connectionRollback:true,cncEnabled:false})).status).toBe(400);
});
it('keeps tunnel credentials out of status, responses, audit logs and installation settings',async()=>{
 const secret='private-cloudflare-test-'.replaceAll('-','')+'A'.repeat(64);const response=await put({cloudflareEnabled:true,cloudflareHostname:'plant.example.com',cloudflareToken:secret});expect(response.status).toBe(200);expect(JSON.stringify(await response.json())).not.toContain(secret);
 const saved=JSON.parse(fs.readFileSync(path.join(data,'installation.json'),'utf8'));expect(JSON.stringify(saved)).not.toContain(secret);expect(saved.external.url).toBe('https://fallback.example.ts.net');expect(fs.readFileSync(path.join(data,'network/cloudflare-token'),'utf8')).toBe(secret);
 expect(mock.audit).toHaveBeenCalled();const audit=mock.audit.mock.calls[0][0].data.params;expect(audit.cloudflareTokenUpdated).toBe(true);expect(audit.cloudflareToken).toBeUndefined();expect(JSON.stringify(audit)).not.toContain(secret);
 const status=await(await fetch(base,{headers:headers()})).json();expect(status.data).toMatchObject({publicUrl:'https://plant.example.com',fallbackUrl:'https://fallback.example.ts.net',cloudflareTokenSet:true,cloudflareReady:false});expect(JSON.stringify(status)).not.toContain(secret);
});
it('keeps non-HQ roles from changing connector credentials',async()=>{
 const before=fs.readFileSync(path.join(data,'installation.json'),'utf8');mock.account.mockResolvedValue({...account,role:'ADMIN'});expect((await put({cloudflareEnabled:false})).status).toBe(403);expect(fs.readFileSync(path.join(data,'installation.json'),'utf8')).toBe(before);expect(mock.audit).not.toHaveBeenCalled();
});
it('rejects malformed secrets/hostnames and avoids mixed provider changes',async()=>{
 expect((await put({cloudflareToken:{unexpected:true}})).status).toBe(400);
 expect((await put({cloudflareHostname:'https://user:password@example.com'})).status).toBe(409);
 expect((await put({cloudflareEnabled:true,externalEnabled:false})).status).toBe(409);expect(mock.audit).not.toHaveBeenCalled();
});
