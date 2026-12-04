// A server's existing pool is not proof that another host-side DB connection is ready.
// Wait only for connection-unavailable P1001; never retry auth/schema/data failures.
async function waitTestDatabase(db, options = {}) {
  const now = options.now || Date.now, sleep = options.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const started = now(), timeout = options.timeoutMs ?? 30000; let retries = 0;
  while (true) {
    try { await db.$queryRawUnsafe('SELECT 1'); return { retries, elapsedMs: now() - started }; }
    catch (error) {
      if ((error.code || error.errorCode) !== 'P1001') throw error;
      if (now() - started >= timeout) throw Error('TEST_DB_HOST_READY_TIMEOUT', { cause: error });
      retries++; (options.onRetry || (() => console.warn('Test DB host connection pending (P1001)')))(retries);
      await db.$disconnect().catch(() => {}); await sleep(Math.min(1000, timeout - (now() - started)));
    }
  }
}
module.exports = { waitTestDatabase };
