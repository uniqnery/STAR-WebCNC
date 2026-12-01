const net = require('node:net');
function request(name, message, optional = false) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(`\\\\.\\pipe\\${name}`); let response = '';
    socket.setEncoding('utf8'); socket.on('data', value => { response += value; });
    socket.on('error', error => optional && ['ENOENT', 'ECONNREFUSED'].includes(error.code) ? resolve(false) : reject(new Error('LOCAL_SERVICE_CONTROL_FAILED')));
    socket.on('connect', () => socket.write(message + '\n'));
    socket.on('close', () => response.startsWith('ok') || response.startsWith('accepted') ? resolve(true) : response ? reject(new Error('LOCAL_SERVICE_STOP_REJECTED')) : resolve(false));
    socket.setTimeout(120000, () => { socket.destroy(); reject(new Error('LOCAL_SERVICE_STOP_TIMEOUT')); });
  });
}
function createCommandServer(handler) {
  return net.createServer(socket => {
    let input = '', dispatched = false;
    socket.on('error', () => {}); // A caller may leave during a slow, already-authorized stop.
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('data', value => {
      if (dispatched) return;
      input += value;
      if (input.length > 2048) { socket.destroy(); return; }
      const end = input.indexOf('\n'); if (end < 0) return;
      dispatched = true;
      socket.setTimeout(0);
      Promise.resolve().then(() => handler(input.slice(0, end))).then(reply => { if (!socket.destroyed) socket.end(reply + '\n'); }, () => { if (!socket.destroyed) socket.end('failed\n'); });
    });
  });
}
module.exports = { request, createCommandServer };
