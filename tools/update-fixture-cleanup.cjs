const fs = require('node:fs');
const path = require('node:path');

function cleanUpdateFixture(root, folder, docker) {
  const parent = fs.realpathSync(path.join(root, 'output', 'update-smoke'));
  const fixture = fs.realpathSync(folder);
  if (path.dirname(fixture) !== parent || !/^[0-9a-f-]{36}$/i.test(path.basename(fixture))) {
    throw new Error('Invalid update fixture directory');
  }
  const app = path.join(fixture, 'Program With Spaces');
  const data = path.join(fixture, 'Data With Spaces');
  for (const directory of [app, data]) {
    if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) {
      throw new Error('Update fixture contains a linked directory');
    }
  }

  const logs = path.join(data, 'logs');
  if (fs.existsSync(logs)) {
    if (fs.lstatSync(logs).isSymbolicLink()) throw new Error('Update fixture contains linked logs');
    const retained = path.join(fixture, 'logs');
    fs.mkdirSync(retained, { recursive: true });
    if (fs.realpathSync(retained) !== retained) throw new Error('Invalid retained log directory');
    for (const entry of fs.readdirSync(logs, { withFileTypes: true })) {
      if (entry.isFile() && /\.log(?:\.\d+)?$/i.test(entry.name)) {
        fs.copyFileSync(path.join(logs, entry.name), path.join(retained, entry.name));
      }
    }
  }

  const marker = path.join(data, 'installation.json');
  if (fs.existsSync(marker)) {
    const settings = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (settings.product !== 'SmartThinkingPro' || !/^[a-f0-9]{16}$/.test(settings.id)
      || path.resolve(settings.installDirectory) !== app) {
      throw new Error('Invalid update fixture installation marker');
    }
    const filter = ['--filter', 'label=com.docker.compose.project=smartthinkingpro-' + settings.id];
    const containers = docker(['ps', '-aq', ...filter]).split(/\s+/).filter(Boolean);
    if (containers.length) docker(['rm', '-f', ...containers]);
    for (const resource of ['network', 'volume']) {
      const names = docker([resource, 'ls', ...filter, '--format', '{{.Name}}']).split(/\s+/).filter(Boolean);
      if (names.length) docker([resource, 'rm', ...names]);
    }
  }
  for (const directory of [app, data]) fs.rmSync(directory, { recursive: true, force: true });
}

module.exports = { cleanUpdateFixture };
