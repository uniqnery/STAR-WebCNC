const fs = require('node:fs'), path = require('node:path');
const sizes = [16, 24, 32, 48, 64, 128, 256];
function verifyIcon(file) {
  const b = fs.readFileSync(file);
  if (b.length < 6 || b.readUInt16LE(0) !== 0 || b.readUInt16LE(2) !== 1 || b.readUInt16LE(4) !== sizes.length || b.length < 6 + 16 * sizes.length) throw Error('WINDOWS_ICON_INVALID');
  let next = 6 + 16 * sizes.length;
  for (let n = 0; n < sizes.length; n++) {
    const i = 6 + n * 16, size = sizes[n], length = b.readUInt32LE(i + 8), offset = b.readUInt32LE(i + 12);
    if ((b[i] || 256) !== size || (b[i + 1] || 256) !== size || b.readUInt16LE(i + 6) !== 32 || offset !== next || length < 33 || offset + length > b.length) throw Error('WINDOWS_ICON_FRAME_INVALID');
    const png = b.subarray(offset, offset + length);
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) throw Error('WINDOWS_ICON_PNG_INVALID');
    next = offset + length;
  }
  if (next !== b.length) throw Error('WINDOWS_ICON_TRAILING_DATA');
  return sizes;
}
function verifyWindowsIcon(root, payload) {
  const file = path.join(root, 'installer/assets/star.ico');
  verifyIcon(file);
  const iss = fs.readFileSync(path.join(root, 'installer/SmartThinkingPro.iss'), 'utf8');
  if (!iss.includes('SetupIconFile={#Payload}\\assets\\star.ico') || !iss.includes('UninstallDisplayIcon={app}\\assets\\star.ico')) throw Error('WINDOWS_ICON_SETUP_REFERENCE_MISSING');
  for (const target of ['{group}\\Smart Thinking Pro', '{autodesktop}\\Smart Thinking Pro'])
    if (!iss.split(/\r?\n/).some(line => line.includes(`Name: "${target}";`) && line.includes('IconFilename: "{app}\\assets\\star.ico"'))) throw Error('WINDOWS_ICON_SHORTCUT_REFERENCE_MISSING');
  if (payload && !fs.readFileSync(path.join(payload, 'assets/star.ico')).equals(fs.readFileSync(file))) throw Error('WINDOWS_ICON_PAYLOAD_MISMATCH');
  return { sizes, bytes: fs.statSync(file).size };
}
module.exports = { verifyIcon, verifyWindowsIcon };
if (require.main === module) console.log(JSON.stringify(verifyWindowsIcon(path.resolve(__dirname, '..'), process.argv[2])));
