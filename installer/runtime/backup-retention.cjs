const fs = require('node:fs');
const path = require('node:path');

function keepRecentUpdateBackups(root, installationId, current, keep = 3) {
  const resolvedRoot = fs.realpathSync(root);
  const candidates = [];
  for (const entry of fs.readdirSync(resolvedRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(entry.name)) continue;
    const folder = path.join(resolvedRoot, entry.name);
    if (fs.realpathSync(folder) !== folder) continue;
    let marker;
    try { marker = JSON.parse(fs.readFileSync(path.join(folder, 'auto-update.json'), 'utf8')); }
    catch { continue; }
    if (marker.installationId !== installationId || !Number.isFinite(Date.parse(marker.at)) ||
        !['complete.json', 'program-files.json', 'database.dump'].every(name =>
          fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false })?.isFile())) continue;
    candidates.push({ folder, at: Date.parse(marker.at) });
  }
  const active = fs.realpathSync(current);
  if (!candidates.some(item => item.folder === active)) return 0;
  const old = candidates.filter(item => item.folder !== active).sort((a,b)=>b.at-a.at).slice(keep - 1);
  for (const item of old) fs.rmSync(item.folder, { recursive: true });
  return old.length;
}

module.exports = { keepRecentUpdateBackups };
