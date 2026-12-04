const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { verifyIcon, verifyWindowsIcon } = require('./windows-icon.cjs');
const root = path.resolve(__dirname, '..');
test('installer and both shortcuts reference the complete seven-size STAR icon', () => {
  assert.deepEqual(verifyWindowsIcon(root).sizes, [16, 24, 32, 48, 64, 128, 256]);
  const builder = fs.readFileSync(path.join(root, 'tools/build-installer.cjs'), 'utf8');
  assert.ok(builder.includes("copy('installer/assets', path.join(payload, 'assets'))"));
  assert.ok(builder.includes('verifyWindowsIcon(root, payload)'));
});
test('rejects malformed/truncated icons and verifies an independent payload copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'star-icon-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'assets')); const icon = path.join(dir, 'assets/star.ico');
    fs.copyFileSync(path.join(root, 'installer/assets/star.ico'), icon);
    assert.ok(verifyWindowsIcon(root, dir).bytes > 0);
    const buffer = fs.readFileSync(icon); buffer.writeUInt32LE(0xffffffff, 18); fs.writeFileSync(icon, buffer);
    assert.throws(() => verifyIcon(icon), /WINDOWS_ICON/);
    assert.throws(() => verifyWindowsIcon(root, dir), /WINDOWS_ICON_PAYLOAD_MISMATCH/);
    fs.writeFileSync(icon, buffer.subarray(0, 8)); assert.throws(() => verifyIcon(icon), /WINDOWS_ICON/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
