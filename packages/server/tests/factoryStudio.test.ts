import express from 'express';
import { expect, test, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { factoryStudioSchema } from '../src/lib/factoryStudioSchema';
import sample from '../../web/src/components/factory/sample.json';

const values=vi.hoisted(()=>new Map<string,string>());
vi.mock('../src/lib/prisma',()=>({ prisma:{
  machine:{count:async({where}:{where:{machineId:{in:string[]}}})=>where.machineId.in.filter(id=>id==='MC-QA').length},
  globalSetting:{
    findUnique:async({where}:{where:{key:string}})=>values.has(where.key)?{value:values.get(where.key)}:null,
    create:async({data}:{data:{key:string;value:string}})=>{
      if(values.has(data.key))throw Object.assign(new Error('Already exists'),{code:'P2002'});
      values.set(data.key,data.value);
    },
    updateMany:async({where,data}:{where:{key:string;value:{equals:string}};data:{value:string}})=>{
      if(values.get(where.key)!==where.value.equals)return {count:0};
      values.set(where.key,data.value);return {count:1};
    },
  },
}}));
vi.mock('../src/middleware/auth',()=>({
  authenticate:(req:Request,res:Response,next:NextFunction)=>{if(!req.get('X-Test-Role'))res.sendStatus(401);else {Object.assign(req,{user:{id:'qa',username:'qa',role:req.get('X-Test-Role')}});next();}},
  requireRole:(roles:string[])=>(req:Request,res:Response,next:NextFunction)=>{
    if(roles.includes(req.get('X-Test-Role') ?? ''))next();else res.sendStatus(403);
  },
}));
vi.mock('../src/routes/installation',()=>({default:express.Router()}));

test('Factory Studio validates shared layouts, enforces editor role, and preserves legacy layout and newer revisions',async()=>{
  values.set('factory.layout','{"legacy":true}');
  const {default:routes}=await import('../src/routes/settings');
  const server=express().use(express.json()).use(routes).listen(0,'127.0.0.1');
  try{
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const address=server.address();
    if(!address||typeof address==='string')throw new Error('Missing server address');
    const url=`http://127.0.0.1:${address.port}/factory-studio`;
    const write=(role:string,body:unknown)=>fetch(url,{method:'PUT',headers:{'Content-Type':'application/json','X-Test-Role':role},body:JSON.stringify(body)});
    const document=factoryStudioSchema.parse({version:1,revision:0,...sample,view:{yaw:-.35,pitch:.63,zoom:1}});
    document.factory.placements[0].deviceId='MC-QA';
    expect((await fetch(url)).status).toBe(401);
    expect((await write('USER',document)).status).toBe(403);
    expect((await write('ADMIN',document)).status).toBe(403);
    const missing=structuredClone(document);missing.factory.placements[0].deviceId='MC-MISSING';
    expect((await write('HQ_ENGINEER',missing)).status).toBe(400);
    const duplicate=structuredClone(document);duplicate.factory.placements[1].deviceId='MC-QA';
    expect((await write('HQ_ENGINEER',duplicate)).status).toBe(400);
    const saved=await write('HQ_ENGINEER',document);
    expect(saved.status).toBe(200);
    expect((await saved.json()).data.revision).toBe(1);
    const next={...document,revision:1,view:{...document.view,offset:[2,0,-1]}};
    const results=await Promise.all([write('HQ_ENGINEER',next),write('HQ_ENGINEER',next)]);
    expect(results.map(response=>response.status).sort()).toEqual([200,409]);
    const read=await fetch(url,{headers:{'X-Test-Role':'USER'}});
    const final=(await read.json()).data;
    expect(final.revision).toBe(2);
    expect(final.view.offset).toEqual([2,0,-1]);
    expect(values.get('factory.layout')).toBe('{"legacy":true}');
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
