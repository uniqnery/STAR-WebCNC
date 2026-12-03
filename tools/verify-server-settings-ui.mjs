// Isolated DOM interaction test; never calls a real server or network manager.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const root = process.cwd(), runtime = path.join(root, 'agent-runtime/startup/server-settings-ui-check');
const domModule = path.join(root, 'agent-runtime/startup/count-ui-check/node_modules/happy-dom/lib/index.js');
if (!fs.existsSync(domModule)) throw Error('Install the isolated happy-dom test dependency used by verify-user-management-ui.mjs before running this check.');
const { Window } = await import(pathToFileURL(domModule));
const window = new Window({ url: 'http://localhost:5173/admin/setup' });
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Event']) Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react'), { act } = React, { createRoot } = await import('react-dom/client'), { MemoryRouter } = await import('react-router-dom');
const fixture = { data: { supported: false }, fail: false, writes: [], confirmations: 0 };
globalThis.__serverSettingsTest = { api: {
  get: async () => fixture.fail ? { success: false, error: { message: '상태 조회 실패' } } : { success: true, data: fixture.data },
  put: async (...args) => { fixture.writes.push(args); return { success: true }; },
} };
window.confirm = () => { fixture.confirmations++; return true; };
fs.mkdirSync(runtime, { recursive: true });
const output = path.join(runtime, 'component.mjs');
await build({ entryPoints: [path.join(root, 'packages/web/src/components/InstallationSetup.tsx')], outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', plugins: [{ name: 'mock-api', setup(b) {
  b.onResolve({ filter: /\/lib\/api$/ }, () => ({ path: 'api', namespace: 'test' }));
  b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ loader: 'js', contents: 'export const api=globalThis.__serverSettingsTest.api;' }));
} }] });
const { InstallationSetup } = await import(pathToFileURL(output));
const host = document.createElement('div'); document.body.append(host); const view = createRoot(host);
const flush = () => new Promise(resolve => setImmediate(resolve));
const button = label => [...host.querySelectorAll('button')].find(node => node.textContent === label);
const click = element => act(async () => { element.click(); await flush(); });
let checks = 0, key = 0;
const check = (condition, message) => { assert(condition, message); checks++; };
const mount = () => act(async () => { view.render(React.createElement(MemoryRouter, null, React.createElement(InstallationSetup, { key: ++key }))); await flush(); });
try {
  await mount();
  const select = host.querySelector('[aria-label="접속 방식"]');
  check(!!select && select.options.length === 4, 'development preview displays all four choices');
  check(host.textContent.includes('미리보기') && host.textContent.includes('http://localhost:5173'), 'preview labels current browser address accurately');
  check(button('접속 방식 적용').disabled, 'preview cannot apply settings');
  await act(async () => { select.value = 'cloudflare'; select.dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); });
  check(!!host.querySelector('[aria-label="터널 인증 토큰"]') && !!host.querySelector('[aria-label="Cloudflare 카메라 연결"]'), 'changing preview mode reveals Cloudflare fields');
  await click(button('접속 방식 적용'));
  check(fixture.writes.length === 0 && fixture.confirmations === 0, 'preview never confirms or sends network writes');
  check(!host.textContent.includes('서버 경로 확인됨') && !button('이전 접속 설정 복구'), 'preview claims neither live readiness nor rollback capability');
  fixture.data = { supported: true, localUrl: 'http://127.0.0.1:17300', connectionMode: 'local', connectionAppliedMode: 'local', connectionReady: true, connectionRollbackAvailable: true, externalPort: 443, activeMachines: 2, templates: 1, report: { agentCount: 2 } };
  await mount();
  check(!button('접속 방식 적용').disabled && !!button('이전 접속 설정 복구'), 'managed installation retains apply and rollback controls');
  await click(button('접속 방식 적용'));
  check(fixture.writes.length === 1 && fixture.writes[0][1].connectionMode === 'local', 'managed installation still submits selected policy');
  check(host.textContent.includes('2개 / 활성 설비 2대'), 'managed Agent counts remain visible');
  fixture.data = { supported: false }; await click(button('연결 상태 확인'));
  check(button('접속 방식 적용').disabled && !button('이전 접속 설정 복구'), 'losing management capability disables writes again');
  fixture.fail = true; await mount();
  check(host.textContent.includes('상태 조회 실패') && !host.querySelector('[aria-label="접속 방식"]'), 'initial fetch failure stays an explicit error, not a valid preview');
  console.log(JSON.stringify({ success: true, checks, realServerRequests: false, realNetworkChanges: false }));
} finally { await act(async () => view.unmount()); await window.happyDOM.close(); }
