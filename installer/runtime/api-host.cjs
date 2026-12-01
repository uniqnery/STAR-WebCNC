// Installed API lifecycle wrapper: graceful shutdown is available even after parent failure.
const { createCommandServer } = require('./ipc.cjs');
const pipe = process.env.SMART_THINKING_API_PIPE, secret = process.env.SMART_THINKING_SERVICE_SECRET;
if (!pipe || !secret) throw new Error('PACKAGED_API_CONFIGURATION_REQUIRED');
const server = createCommandServer(input => { if (input.trim() !== secret) return 'denied'; setTimeout(() => process.emit('SIGTERM'), 50); return 'ok'; });
server.on('error', () => process.exit(1));
server.listen(`\\\\.\\pipe\\${pipe}`, () => require(process.env.SMART_THINKING_SERVER_MAIN));
