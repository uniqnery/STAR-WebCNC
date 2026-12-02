const fs = require('node:fs');
function redact(value, settings = {}) {
  let text = String(value || 'UNKNOWN_STARTUP_ERROR').replace(/([a-z]+:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/\beyJ[A-Za-z0-9_.-]+/g, '[redacted-token]');
  function scrub(object) { for (const [key, value] of Object.entries(object || {})) {
    if (value && typeof value === 'object') scrub(value);
    else if (/password|secret|registrationcode|privatekey|token/i.test(key) && typeof value === 'string' && value.length >= 6) text = text.split(value).join('[redacted]');
  } }
  scrub(settings); return text.slice(0, 1800);
}
function serverError(file, from = 0) {
  if (!fs.existsSync(file)) return '';
  const size = fs.statSync(file).size, start = Math.max(from, size - 16384), buffer = Buffer.alloc(Math.max(0, size - start));
  const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, buffer, 0, buffer.length, start); } finally { fs.closeSync(fd); }
  const lines = buffer.toString('utf8').split(/\r?\n/);
  return lines.find(line => /Cannot find module|RUNTIME_DEPENDENCY_|Error:|EADDRINUSE|ERR_/.test(line)) || '';
}
class StartupState {
  constructor({ now = Date.now, timeoutMs = 300000, maxCrashes = 3 } = {}) { this.now = now; this.timeoutMs = timeoutMs; this.maxCrashes = maxCrashes; this.reset(); }
  reset() { this.startedAt = this.now(); this.crashes = 0; this.blocked = false; }
  ready() { this.startedAt = this.now(); this.crashes = 0; this.blocked = false; }
  failure(error, crashed = false) {
    if (crashed) this.crashes++;
    const reason = String(error.message || error);
    const permanent = /RUNTIME_DEPENDENCY_|PACKAGED_NODE_|SCHEMA_CHANGE_|EXISTING_DATABASE_|SERVER_IDENTITY_|WEB_PORT_IN_USE|PORT_CONFLICT_/.test(reason);
    this.blocked = permanent || this.crashes >= this.maxCrashes || this.now() - this.startedAt >= this.timeoutMs;
    return { stage: this.blocked ? 'failed' : 'waiting', errorCode: permanent ? reason.split(/[:\s]/)[0] : this.crashes >= this.maxCrashes ? 'SERVER_REPEATED_EXIT' : this.blocked ? 'STARTUP_TIMEOUT' : 'STARTUP_PENDING', message: reason, retry: this.blocked ? 'Open Smart Thinking Pro again after correcting the error.' : 'Startup check will retry.' };
  }
}
module.exports = { redact, serverError, StartupState };
