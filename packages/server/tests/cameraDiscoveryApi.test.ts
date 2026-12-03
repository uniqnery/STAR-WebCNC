import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const mock=vi.hoisted(()=>({ account:vi.fn(),settings:vi.fn(),save:vi.fn(),discover:vi.fn() }));
vi.mock('../src/lib/prisma',()=>({prisma:{user:{findUnique:mock.account},globalSetting:{findUnique:mock.settings,upsert:mock.save}}}));
vi.mock('../src/lib/cameraDiscovery',async original=>({...await original<typeof import('../src/lib/cameraDiscovery')>(),discoverCamera:mock.discover}));
vi.mock('../src/lib/cameraRelay',()=>({ensureCameraRelay:vi.fn(async()=>{}),reconcileCameraRelays:vi.fn(async()=>{})}));
import router from '../src/routes/camera';
import {generateAccessToken}from '../src/auth/jwt';
let server:Server,base:string;
const camera={id:'camera-test',ipAddress:'192.168.0.60',rtspPort:554,username:'admin',password:'stored-private-secret',streamPath:'/stream1',enabled:true};
async function post(path:string,body:unknown,role:'USER'|'ADMIN'|'HQ_ENGINEER'='HQ_ENGINEER'){
 mock.account.mockResolvedValue({id:'test-user',username:'test',role,isActive:true,isApproved:true,authVersion:0});
 return fetch(base+path,{method:path==='/configs'?'PUT':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+generateAccessToken({userId:'test-user',username:'test',role})},body:JSON.stringify(body)});
}
beforeAll(async()=>{const app=express();app.use(express.json());app.use('/camera',router);server=createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/camera`});
afterAll(async()=>{server.closeIdleConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))});
beforeEach(()=>{vi.clearAllMocks();mock.settings.mockResolvedValue({value:JSON.stringify([camera])});mock.save.mockResolvedValue({});mock.discover.mockResolvedValue({streamPath:'/stream1'})});
it.each(['USER','ADMIN'] as const)('blocks %s from probing or changing camera registrations',async role=>{
 expect((await post('/discover',{...camera,password:''},role)).status).toBe(403);
 expect((await post('/configs',[],role)).status).toBe(403);
 expect(mock.discover).not.toHaveBeenCalled();expect(mock.save).not.toHaveBeenCalled();
});
it.each(['USER','ADMIN','HQ_ENGINEER'] as const)('preserves masked camera reads for %s',async role=>{
 mock.account.mockResolvedValue({id:'test-user',username:'test',role,isActive:true,isApproved:true,authVersion:0});
 const response=await fetch(base+'/configs',{headers:{Authorization:'Bearer '+generateAccessToken({userId:'test-user',username:'test',role})}});
 expect(response.status).toBe(200);const result=await response.json();expect(result.data[0].password).toBe('●●●●●●');
});
it('uses saved credentials without exposing them or modifying settings',async()=>{
 const response=await post('/discover',{...camera,password:'',streamPath:'/Stream1'});
 expect(response.status).toBe(200);const text=await response.text();expect(text).not.toContain(camera.password);
 expect(mock.discover.mock.calls[0][0].password).toBe(camera.password);
 expect(mock.discover.mock.calls[0][1][0]).toBe('/stream1');expect(mock.save).not.toHaveBeenCalled();
});
it.each(['AUTH_ERROR','NETWORK_ERROR','TIMEOUT','PATH_NOT_FOUND'])('returns a distinct %s without private data',async code=>{
 mock.discover.mockResolvedValue({code});const response=await post('/discover',camera);expect(response.status).toBe(400);expect((await response.json()).error.code).toBe(code);
});
it.each(['','●●●●●●'])('keeps the saved password when the client sends an empty value or mask',async password=>{
 expect((await post('/configs',[{...camera,password}])).status).toBe(200);
 expect(JSON.parse(mock.save.mock.calls[0][0].update.value)[0].password).toBe(camera.password);
});
it('validates endpoint input before network probing',async()=>{
 expect((await post('/discover',{...camera,ipAddress:'127.0.0.1\r\nfoo'})).status).toBe(400);expect(mock.discover).not.toHaveBeenCalled();
});
it('applies a password edit to aliases of the same physical source while preserving other sources',async()=>{
 const alias={...camera,id:'alias'},other={...camera,id:'other',ipAddress:'192.168.0.61'};
 mock.settings.mockResolvedValue({value:JSON.stringify([camera,alias,other])});
 const response=await post('/configs',[{...camera,password:'new-private-secret'},{...alias,password:'●●●●●●'},{...other,password:''}]);
 expect(response.status).toBe(200);
 expect(JSON.parse(mock.save.mock.calls[0][0].update.value).map((c:any)=>c.password)).toEqual(['new-private-secret','new-private-secret',camera.password]);
});
it('rejects conflicting password changes to the same source before saving anything',async()=>{
 const alias={...camera,id:'alias'};mock.settings.mockResolvedValue({value:JSON.stringify([camera,alias])});
 expect((await post('/configs',[{...camera,password:'one'},{...alias,password:'two'}])).status).toBe(400);expect(mock.save).not.toHaveBeenCalled();
});
