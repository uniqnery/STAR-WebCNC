// Installed API lifecycle wrapper: graceful shutdown is available even after parent failure.
const { createCommandServer } = require('./ipc.cjs');
const path = require('node:path');
const { assertInstalled, restrictResolution } = require('./dependencies.cjs');
const pipe = process.env.SMART_THINKING_API_PIPE, secret = process.env.SMART_THINKING_SERVICE_SECRET;
if (!pipe || !secret) throw new Error('PACKAGED_API_CONFIGURATION_REQUIRED');
const main = process.env.SMART_THINKING_SERVER_MAIN;
if (!main || !path.isAbsolute(main)) throw new Error('PACKAGED_API_CONFIGURATION_REQUIRED');
const serverRoot = path.resolve(path.dirname(main), '..');
assertInstalled(serverRoot);
restrictResolution([serverRoot, __dirname]);
const server = createCommandServer(input => { if (input.trim() !== secret) return 'denied'; setTimeout(() => process.emit('SIGTERM'), 50); return 'ok'; });
server.on('error', error => { console.error('[API lifecycle]', error.code, error.message); process.exit(1); });
server.listen(`\\\\.\\pipe\\${pipe}`, () => require(process.env.SMART_THINKING_SERVER_MAIN));
