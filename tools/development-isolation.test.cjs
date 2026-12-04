const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),compose=path.join(root,'docker/docker-compose.development.yml');
const {validateDevelopmentEnvironment}=require('./initialize-development-db.cjs');
test('desktop development uses separate loopback ports, project, volumes and no automatic restart',()=>{
 const config=JSON.parse(execFileSync('docker.exe',['compose','-f',compose,'-p','stp-development','config','--format','json'],{cwd:root,env:{...process.env,STP_DEV_DATABASE_PASSWORD:'shape-validation-only'},windowsHide:true,encoding:'utf8'}));
 assert.equal(config.name,'stp-development');
 for(const [name,port,target] of [['database',17401,5432],['redis',17402,6379],['mqtt',17403,1883]]){
  const s=config.services[name];assert.equal(s.restart,'no');assert.equal(s.container_name,undefined);
  assert.equal(s.ports.length,1);assert.equal(s.ports[0].host_ip,'127.0.0.1');assert.equal(Number(s.ports[0].published),port);assert.equal(s.ports[0].target,target);
 }
 assert.equal(config.services.database.environment.POSTGRES_DB,'smartthinkingpro_dev');
 for(const volume of Object.values(config.volumes))assert.ok(volume.name.startsWith('stp-development_'));
 assert.equal(config.networks.default.name,'stp-development_default');
});
test('development refuses to substitute an installed or built-in database password',()=>{
 const result=spawnSync('docker.exe',['compose','-f',compose,'config','--quiet'],{cwd:root,env:{...process.env,STP_DEV_DATABASE_PASSWORD:''},windowsHide:true,encoding:'utf8'});
 assert.notEqual(result.status,0);assert.match(result.stderr,/STP_DEV_DATABASE_PASSWORD/);
});
test('development env example cannot point at the installed default database',()=>{
 const env=fs.readFileSync(path.join(root,'packages/server/.env.development.example'),'utf8');
 assert.match(env,/^HOST=127\.0\.0\.1$/m);assert.match(env,/^DATABASE_URL=.*127\.0\.0\.1:17401\/smartthinkingpro_dev$/m);
 assert.match(env,/^REDIS_URL=redis:\/\/127\.0\.0\.1:17402$/m);assert.match(env,/^MQTT_BROKER_URL=mqtt:\/\/127\.0\.0\.1:17403$/m);
 assert.doesNotMatch(env,/^INSTALLATION_ROOT=/m);
});
test('initialization accepts only the separate development DB and transport services',()=>{
 const valid={DATABASE_URL:'postgresql://smartthinkingpro_dev:fixture-only@127.0.0.1:17401/smartthinkingpro_dev',REDIS_URL:'redis://127.0.0.1:17402',MQTT_BROKER_URL:'mqtt://127.0.0.1:17403',HOST:'127.0.0.1'};
 assert.doesNotThrow(()=>validateDevelopmentEnvironment(valid));
 for(const patch of [
  {DATABASE_URL:'postgresql://smartthinkingpro:fixture-only@127.0.0.1:17301/smartthinkingpro'},
  {DATABASE_URL:'postgresql://smartthinkingpro_dev:fixture-only@127.0.0.1:5432/smartthinkingpro_dev'},
  {DATABASE_URL:'postgresql://smartthinkingpro_dev:fixture-only@192.168.0.1:17401/smartthinkingpro_dev'},
  {DATABASE_URL:'postgresql://smartthinkingpro_dev:fixture-only@127.0.0.1:17401/smartthinkingpro'},
  {DATABASE_URL:'postgresql://smartthinkingpro_dev:fixture-only@127.0.0.1:17401/smartthinkingpro_dev?schema=installed'},
  {REDIS_URL:'redis://127.0.0.1:17302'},{MQTT_BROKER_URL:'mqtt://127.0.0.1:17303'},{HOST:'0.0.0.0'},
  {INSTALLATION_ROOT:'C:/Program Files/SmartThinkingPro'},{TEMPLATES_DIR:'C:/ProgramData/SmartThinkingPro/templates'},
 ])assert.throws(()=>validateDevelopmentEnvironment({...valid,...patch}),/DEVELOPMENT_/);
});
