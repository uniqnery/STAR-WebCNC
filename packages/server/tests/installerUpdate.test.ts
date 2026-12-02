import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
const { updatePlan } = require('../../../installer/runtime/update-policy.cjs');
it('permits only an owned exact prior baseline or the same schema', () => {
 const root=path.resolve('output/update-policy-'+randomUUID()),app=path.join(root,'app'),data=path.join(root,'data');
 fs.mkdirSync(path.join(app,'releases/2.0.0.3'),{recursive:true});fs.mkdirSync(data,{recursive:true});
 const old=createHash('sha256').update('baseline').digest('hex'),next='b'.repeat(64);
 const metadata={version:'2.0.0.4',schemaHash:next,schemaUpdates:[{fromVersion:'2.0.0.3',fromSchemaHash:old}]};
 fs.writeFileSync(path.join(app,'install.json'),JSON.stringify({version:'2.0.0.3',data,installationId:'owned'}));
 fs.writeFileSync(path.join(app,'releases/2.0.0.3/schema.sql'),'baseline');
 fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify({product:'SmartThinkingPro',id:'owned',installDirectory:app}));
 const state=(hash:string)=>fs.writeFileSync(path.join(data,'schema.json'),JSON.stringify({hash}));
 try {
  state(old);expect(updatePlan(app,metadata)).toMatchObject({schema:old,migration:true});
  state(next);expect(updatePlan(app,metadata)).toMatchObject({schema:next,migration:false});
  state('unknown');expect(()=>updatePlan(app,metadata)).toThrow('SCHEMA_CHANGE_REQUIRES_VERIFIED_UPDATE_PACKAGE');
  state(old);fs.writeFileSync(path.join(app,'releases/2.0.0.3/schema.sql'),'changed');expect(()=>updatePlan(app,metadata)).toThrow('UPDATE_BASELINE_MISMATCH');
  fs.writeFileSync(path.join(data,'installation.json'),JSON.stringify({product:'SmartThinkingPro',id:'someone-else',installDirectory:app}));expect(()=>updatePlan(app,metadata)).toThrow('UPDATE_OWNERSHIP_MISMATCH');
 } finally { if(!root.startsWith(path.resolve('output')+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true}); }
});
