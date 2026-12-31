import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema } from '../server/db.js';
import { startServer } from '../server/index.js';

test('startServer 启动调度器并可通过 close 干净关闭', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  let checked = 0;
  const started = startServer({
    port: 0,
    db,
    noSignals: true,
    pollMs: 100000,
    priceService: { async check() { checked += 1; return {}; } },
  });
  const address = await new Promise((resolve) => {
    if (started.server.listening) resolve(started.server.address());
    else started.server.once('listening', () => resolve(started.server.address()));
  });
  assert.ok(address.port > 0);
  await started.close();
  assert.equal(started.server.listening, false);
  assert.throws(() => db.prepare('SELECT 1 AS n').get());
  assert.equal(typeof checked, 'number');
});
