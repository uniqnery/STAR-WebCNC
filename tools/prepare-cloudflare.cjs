// Fetches only the pinned official connector; no tunnel credentials or account access.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
async function prepare(destination,request=fetch){
 const root=path.resolve(__dirname,'..'),policy=JSON.parse(fs.readFileSync(path.join(root,'installer/cloudflare-runtime.json'),'utf8').replace(/^\uFEFF/,''));
 if(!/^\d{4}\.\d+\.\d+$/.test(policy.version)||policy.url!==`https://github.com/cloudflare/cloudflared/releases/download/${policy.version}/cloudflared-windows-amd64.exe`||!/^[a-f0-9]{64}$/.test(policy.sha256))throw Error('CLOUDFLARE_RELEASE_POLICY_INVALID');
 fs.mkdirSync(destination,{recursive:true});const file=path.join(destination,'cloudflared.exe');
 const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
 if(fs.existsSync(file)){if(digest(fs.readFileSync(file))!==policy.sha256)throw Error('CLOUDFLARE_EXISTING_BINARY_MISMATCH');}
 else{const response=await request(policy.url,{signal:AbortSignal.timeout(120000)});if(!response.ok)throw Error('CLOUDFLARE_DOWNLOAD_FAILED');const bytes=Buffer.from(await response.arrayBuffer());if(digest(bytes)!==policy.sha256)throw Error('CLOUDFLARE_DOWNLOAD_HASH_MISMATCH');fs.writeFileSync(file+'.tmp',bytes);fs.renameSync(file+'.tmp',file);}
 const licenseUrl=`https://raw.githubusercontent.com/cloudflare/cloudflared/${policy.version}/LICENSE`;if(policy.license!==licenseUrl)throw Error('CLOUDFLARE_LICENSE_SOURCE_INVALID');
 const license=await request(licenseUrl,{signal:AbortSignal.timeout(30000)});if(!license.ok)throw Error('CLOUDFLARE_LICENSE_DOWNLOAD_FAILED');fs.writeFileSync(path.join(destination,'CLOUDFLARE-LICENSE.txt'),await license.text());
 return {version:policy.version,sha256:policy.sha256};
}
module.exports={prepare};
if(require.main===module)prepare(path.resolve(process.argv[2]||'output/cloudflare-runtime')).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
