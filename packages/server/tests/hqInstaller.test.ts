import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

it('initializes without a plaintext HQ code and migrates old config with a private backup', () => {
 const root=path.resolve('output/hq-registration-test-'+randomUUID()),app=path.join(root,'app'),data=path.join(root,'data');
 fs.mkdirSync(app,{recursive:true}); fs.cpSync('installer/runtime',path.join(app,'runtime'),{recursive:true});
 fs.writeFileSync(path.join(app,'product.json'),JSON.stringify({version:'2.0.0.99',hqRegistrationCodeHash:'a'.repeat(64)}));
 const ports={web:17300,database:17301,redis:17302,mqtt:17303,whep:17304,hls:17305,rtsp:17306,mediaApi:17307,ice:17308,turn:17309};
 const run=()=>execFileSync(process.execPath,['-e',`const d=require(process.argv[1]+'/runtime/deployment.cjs');d.selectPorts=async()=>JSON.parse(process.argv[3]);require(process.argv[1]+'/runtime/manage.cjs').initialize(process.argv[2]).catch(()=>{process.exitCode=1});`,app,data,JSON.stringify(ports)],{encoding:'utf8',windowsHide:true});
 try {
  run(); const fresh=JSON.parse(fs.readFileSync(path.join(data,'installation.json'),'utf8'));
  expect(fresh.hqRegistrationCode).toBeUndefined();
  const legacy={...fresh,hqRegistrationCode:'old-per-install-code',external:{enabled:true,url:'https://example.test'},customSetting:'preserve'};
  fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify(legacy));
  fs.writeFileSync(path.join(data,'initial-registration.txt'),'Create your HQ engineer account using this installation-specific code:\nold-per-install-code\n');
  fs.writeFileSync(path.join(data,'database','preserved-fixture'),'customer-data');
  run(); const migrated=JSON.parse(fs.readFileSync(path.join(data,'installation.json'),'utf8'));
  const {hqRegistrationCode,...expected}=legacy;expect(migrated).toEqual(expected);
  expect(fs.readFileSync(path.join(data,'database','preserved-fixture'),'utf8')).toBe('customer-data');
  const saved=fs.readdirSync(path.join(data,'backups')).filter(x=>x.startsWith('hq-registration-'));expect(saved).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(path.join(data,'backups',saved[0],'installation.json'),'utf8'))).toEqual(legacy);
  const guide=fs.readFileSync(path.join(data,'initial-registration.txt'),'utf8');expect(guide).not.toContain('old-per-install-code');expect(guide).toContain('\nOpen: http://127.0.0.1:17300\n');
  fs.writeFileSync(path.join(app,'product.json'),JSON.stringify({version:'2.0.0.99'}));
  const before=fs.readFileSync(path.join(data,'installation.json'),'utf8'); expect(()=>run()).toThrow();expect(fs.readFileSync(path.join(data,'installation.json'),'utf8')).toBe(before);
 } finally {
  if(!root.startsWith(path.resolve('output')+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});
 }
});
import { expect as expectPayload, it as testPayload } from 'vitest';
testPayload('blocks private codes in payloads, including matches across stream chunks', () => {
 const root=path.resolve('output/hq-payload-test-'+randomUUID()),payload=path.join(root,'payload');
 const {assertPublicPayload}=require('../../../tools/hq-registration.cjs');
 fs.mkdirSync(path.join(root,'docs/private'),{recursive:true});fs.mkdirSync(payload,{recursive:true});
 fs.writeFileSync(path.join(root,'docs/private/installation-key.txt'),'[본사 엔지니어 가입 코드 — 12자리]\nABCDEFGH2345\n');
 try {
  fs.writeFileSync(path.join(payload,'product.json'),JSON.stringify({hqRegistrationCodeHash:'a'.repeat(64)}));
  expectPayload(()=>assertPublicPayload(root,payload)).not.toThrow();
  fs.writeFileSync(path.join(payload,'leak.bin'),Buffer.concat([Buffer.alloc(65530),Buffer.from('ABCDEFGH2345')]));
  expectPayload(()=>assertPublicPayload(root,payload)).toThrow('PLAINTEXT_HQ_CODE_IN_PAYLOAD');
  fs.writeFileSync(path.join(payload,'leak.bin'),'ABCD-EFGH-2345');
  expectPayload(()=>assertPublicPayload(root,payload)).toThrow('PLAINTEXT_HQ_CODE_IN_PAYLOAD');
 } finally {if(!root.startsWith(path.resolve('output')+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
