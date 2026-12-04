const test=require('node:test'),assert=require('node:assert/strict');
const {waitTestDatabase}=require('./wait-test-database.cjs');
test('requires an actual SQL success after temporary unavailable connections',async()=>{
 let attempts=0,clock=0,disconnects=0;
 const result=await waitTestDatabase({$queryRawUnsafe:async()=>{if(++attempts<3)throw {errorCode:'P1001'};return 1;},$disconnect:async()=>{disconnects++;}}, {now:()=>clock,sleep:async ms=>{clock+=ms;},onRetry:()=>{}});
 assert.equal(result.retries,2);assert.equal(attempts,3);assert.equal(disconnects,2);
});
test('does not mask credentials, schema or unknown query failures',async()=>{
 for(const code of ['P1000','P2021','OTHER'])await assert.rejects(waitTestDatabase({$queryRawUnsafe:async()=>{throw Error(code);}},{}),new RegExp(code));
});
test('bounds persistent unavailable connections without returning success',async()=>{
 let clock=0;await assert.rejects(waitTestDatabase({$queryRawUnsafe:async()=>{throw {code:'P1001'};},$disconnect:async()=>{}},{now:()=>clock,sleep:async ms=>{clock+=ms;},timeoutMs:2000,onRetry:()=>{}}),/TEST_DB_HOST_READY_TIMEOUT/);
});
