// Read-only local preview of the real installation component against the disposable test server.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..'), product = require('../installer/product.json');
const fixture = path.join(root, 'output/installation-smoke/fixture-' + product.version), app = path.join(fixture, 'Program Files Test/SmartThinkingPro');
(async () => {
  const install = JSON.parse(fs.readFileSync(path.join(app, 'install.json'))), settings = JSON.parse(fs.readFileSync(path.join(install.data, 'installation.json')));
  const base = 'http://127.0.0.1:' + settings.ports.web, dependency = createRequire(path.join(app, 'releases', product.version, 'server/package.json'));
  const db = new (dependency('@prisma/client').PrismaClient)({ datasources: { db: { url: `postgresql://smartthinkingpro:${settings.databasePassword}@127.0.0.1:${settings.ports.database}/smartthinkingpro` } }, log: [] });
  let user;
  for (let n = 0; n < 45; n++) { try { const health = await (await fetch(base + '/health')).json(); if (health.installationId !== settings.id) throw new Error(); user = await db.user.findFirst({ where: { role: 'HQ_ENGINEER', isActive: true } }); if (user) break; } catch {} await new Promise(r => setTimeout(r, 1000)); }
  if (!user) throw new Error('Read-only UI test account not ready');
  await db.$disconnect();
  const token = dependency('jsonwebtoken').sign({ sub: user.id, username: user.username, role: user.role, authVersion: user.authVersion }, settings.accessSecret, { expiresIn: '5m' });
  const file = path.join(fixture, 'installation-ui.js');
  await require('esbuild').build({ stdin: { contents: "import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import{InstallationSetup}from'./packages/web/src/components/InstallationSetup';createRoot(document.getElementById('root')).render(<BrowserRouter><InstallationSetup/></BrowserRouter>);", resolveDir: root, loader: 'tsx' }, outfile: file, bundle: true, format: 'esm', platform: 'browser', jsx: 'automatic', plugins: [{ name: 'readonly-api', setup(build) { build.onResolve({ filter: /\/lib\/api$/ }, () => ({ path: 'api', namespace: 'readonly' })); build.onLoad({ filter: /.*/, namespace: 'readonly' }, () => ({ contents: 'export const api={get:async path=>(await fetch(path)).json(),put:async()=>({success:false,error:{message:"Read-only verification"}})}', loader: 'js' })); } }] });
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/stop') { res.end('stopped'); server.close(); return; }
    if (req.url === '/api/settings/installation' && req.method === 'GET') { try { const upstream = await fetch(base + req.url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(4000) }); res.setHeader('Content-Type', 'application/json'); res.end(await upstream.text()); } catch { res.writeHead(503).end('{}'); } return; }
    if (req.url === '/ui.js') { res.setHeader('Content-Type', 'text/javascript'); fs.createReadStream(file).pipe(res); return; }
    if (req.url === '/style.css') { const assets = path.join(root, 'packages/web/dist/assets'), css = fs.readdirSync(assets).find(name => name.endsWith('.css')); res.setHeader('Content-Type', 'text/css'); fs.createReadStream(path.join(assets, css)).pipe(res); return; }
    res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="background:#111827;padding:16px"><div id="root"></div><script type="module" src="/ui.js"></script></body></html>');
  });
  server.listen(18183, '127.0.0.1', () => console.log('Read-only installation UI: http://127.0.0.1:18183'));
  setTimeout(() => server.close(), 180000).unref();
})().catch(() => { console.error('Read-only installation UI unavailable'); process.exitCode = 1; });
