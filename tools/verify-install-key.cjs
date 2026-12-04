// Private developer-side check. Never prints or copies the installation key.
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { verifyInstallKey } = require('../installer/runtime/deployment.cjs');
const { readReleaseCredentials, assertPublicPayload } = require('./hq-registration.cjs');
const root = path.resolve(__dirname, '..');
const credentials = readReleaseCredentials(root);
if (!verifyInstallKey(credentials.formattedKey, credentials.keyHash) || verifyInstallKey('WRONG', credentials.keyHash))
  throw new Error('KEY_VERIFIER_MISMATCH');
execFileSync('git.exe', ['check-ignore', '--quiet', 'docs/private/installation-key.txt'], { cwd: credentials.credentialRoot, windowsHide: true });
const result = { validKeyAccepted: true, wrongKeyRejected: true, hqVerifierMatched: true, privateFileIgnoredByGit: true };
if (process.argv[2] !== '--credentials-only') {
  const payload = path.resolve(process.argv[2] || path.join(root, 'output/installer-build/payload'));
  const version = require('../installer/product.json').version;
  if (fs.existsSync(path.join(payload, 'releases', version, 'templates'))) throw new Error('BUNDLED_TEMPLATES_FOUND');
  Object.assign(result, { filesScanned: assertPublicPayload(payload, credentials), plaintextKeyInPayload: false, bundledTemplates: false });
}
console.log(JSON.stringify(result));
