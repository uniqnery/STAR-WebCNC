const fs = require('node:fs');

const LOG_LIMIT = 20 * 1024 * 1024;
const ARCHIVES = 3;

function appendLog(file, chunk, { limit = LOG_LIMIT, archives = ARCHIVES } = {}) {
  const input = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  const data = input.subarray(Math.max(0, input.length - limit));
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  const rotated = size > 0 && size + data.length > limit;
  if (rotated) {
    for (let index = archives; index > 1; index--) {
      const previous = file + '.' + (index - 1);
      const next = file + '.' + index;
      if (fs.existsSync(previous)) { fs.rmSync(next, { force: true }); fs.renameSync(previous, next); }
    }
    const archive = file + '.1';
    if (size <= limit) {
      fs.rmSync(archive, { force: true });
      fs.renameSync(file, archive);
    } else {
      const tail = Buffer.alloc(limit);
      const fd = fs.openSync(file, 'r');
      let bytes;
      try { bytes = fs.readSync(fd, tail, 0, limit, size - limit); }
      finally { fs.closeSync(fd); }
      fs.writeFileSync(archive, tail.subarray(0, bytes));
      fs.truncateSync(file, 0);
    }
  }
  fs.appendFileSync(file, data);
  return rotated;
}

module.exports = { appendLog };
