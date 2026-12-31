import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';

function freshDb() {
  const db = createDb(':memory:');
  initSchema(db);
  return db;
}

test('initSchema 建立三表与两索引且幂等', () => {
  const db = freshDb();
  try {
    initSchema(db);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')").all().map((r) => r.name);
    for (const expected of ['monitor', 'price_snapshot', 'alert', 'idx_price_snapshot_monitor_time', 'idx_alert_monitor_time']) {
      assert.ok(names.includes(expected), `缺少 ${expected}`);
    }
  } finally {
    closeDb(db);
  }
});

test('外键约束与级联删除生效', () => {
  const db = freshDb();
  try {
    assert.throws(() => {
      db.prepare(`INSERT INTO price_snapshot (monitor_id, price, airline, flight_no, depart_time, captured_at)
        VALUES (999, 100, 'A', 'A1', '2027-01-01T08:00:00', '2026-12-31T00:00:00Z')`).run();
    });

    const ts = '2026-12-31T00:00:00.000Z';
    const result = db.prepare(`INSERT INTO monitor (origin, destination, depart_date, cabin, target_price, currency, interval_minutes, active, created_at, updated_at)
      VALUES ('PEK', 'SHA', '2027-01-15', 'economy', 800, 'CNY', 30, 1, ?, ?)`).run(ts, ts);
    const monitorId = Number(result.lastInsertRowid);
    db.prepare(`INSERT INTO price_snapshot (monitor_id, price, airline, flight_no, depart_time, captured_at)
      VALUES (?, 700, '国航', 'CA123', '2027-01-15T09:00:00', ?)`).run(monitorId, ts);
    db.prepare(`INSERT INTO alert (monitor_id, price, target_price, message, triggered_at, notified)
      VALUES (?, 700, 800, 'msg', ?, 1)`).run(monitorId, ts);

    db.prepare('DELETE FROM monitor WHERE id = ?').run(monitorId);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM price_snapshot').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM alert').get().c, 0);
  } finally {
    closeDb(db);
  }
});
