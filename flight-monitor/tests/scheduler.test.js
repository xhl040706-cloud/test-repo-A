import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';
import { createMonitorService } from '../server/services/monitorService.js';
import { createScheduler } from '../server/services/scheduler.js';

function insertMonitor(db, overrides = {}) {
  const ts = '2026-12-31T10:00:00.000Z';
  const row = {
    origin: 'PEK',
    destination: 'SHA',
    depart_date: '2027-01-15',
    cabin: 'economy',
    target_price: 800,
    currency: 'CNY',
    interval_minutes: 30,
    active: 1,
    last_checked_at: null,
    created_at: ts,
    updated_at: ts,
    ...overrides,
  };
  const result = db.prepare(`INSERT INTO monitor
    (origin, destination, depart_date, cabin, target_price, currency, interval_minutes, active, last_checked_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    row.origin, row.destination, row.depart_date, row.cabin, row.target_price,
    row.currency, row.interval_minutes, row.active, row.last_checked_at, row.created_at, row.updated_at,
  );
  return Number(result.lastInsertRowid);
}

test('到期判定：未见检查到期、未到期不触发、边界恰好到期', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  try {
    const neverChecked = insertMonitor(db, { last_checked_at: null });
    const notDue = insertMonitor(db, { last_checked_at: '2026-12-31T10:00:00.000Z' }); // 5 分钟前
    const exactlyDue = insertMonitor(db, { last_checked_at: '2026-12-31T09:30:00.000Z' }); // 恰好 30 分钟
    const inactive = insertMonitor(db, { last_checked_at: null, active: 0 });

    const checkedIds = [];
    const priceService = {
      async check(id) {
        checkedIds.push(id);
        return {};
      },
    };
    const scheduler = createScheduler({
      db,
      priceService,
      now: () => new Date('2026-12-31T10:05:00.000Z'),
      logger: { error() {} },
    });

    const result = await scheduler.tick();
    assert.deepEqual(checkedIds.sort((a, b) => a - b), [neverChecked, exactlyDue].sort((a, b) => a - b));
    assert.equal(result.checked, 2);
    assert.equal(result.failed, 0);
    assert.ok(!checkedIds.includes(notDue));
    assert.ok(!checkedIds.includes(inactive));
  } finally {
    closeDb(db);
  }
});

test('单任务失败不影响其他任务', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  try {
    const failId = insertMonitor(db, { last_checked_at: null });
    const okId = insertMonitor(db, { last_checked_at: null });
    const errors = [];
    const scheduler = createScheduler({
      db,
      priceService: {
        async check(id) {
          if (id === failId) throw new Error('boom');
          return {};
        },
      },
      now: () => new Date('2026-12-31T10:05:00.000Z'),
      logger: { error: (msg) => errors.push(msg) },
    });
    const result = await scheduler.tick();
    assert.equal(result.checked, 1);
    assert.equal(result.failed, 1);
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes('boom'));
    assert.ok(okId);
  } finally {
    closeDb(db);
  }
});

test('tick 重入被跳过', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  try {
    insertMonitor(db, { last_checked_at: null });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const scheduler = createScheduler({
      db,
      priceService: {
        async check() {
          await gate;
          return {};
        },
      },
      now: () => new Date('2026-12-31T10:05:00.000Z'),
      logger: { error() {} },
    });
    const first = scheduler.tick();
    const second = await scheduler.tick();
    assert.deepEqual(second, { skipped: true });
    release();
    const firstResult = await first;
    assert.equal(firstResult.checked, 1);
  } finally {
    closeDb(db);
  }
});

test('start 定时触发，stop 后不再触发', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  try {
    insertMonitor(db, { last_checked_at: null, interval_minutes: 1 });
    let calls = 0;
    const scheduler = createScheduler({
      db,
      priceService: {
        async check() { calls += 1; return {}; },
      },
      pollMs: 20,
      now: () => new Date('2026-12-31T10:05:00.000Z'),
      logger: { error() {} },
    });
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 90));
    await scheduler.stop();
    const callsAtStop = calls;
    assert.ok(callsAtStop >= 2, `应至少触发 2 次，实际 ${callsAtStop}`);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(calls, callsAtStop, 'stop 后不应再触发');
  } finally {
    closeDb(db);
  }
});

test('重启恢复：已有近期 last_checked_at 时首次 tick 不重复抓取', async () => {
  const db = createDb(':memory:');
  initSchema(db);
  try {
    const now = () => new Date('2026-12-31T10:05:00.000Z');
    const monitorService = createMonitorService({ db, now });
    const monitor = monitorService.create({
      origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, interval_minutes: 30,
    });
    db.prepare('UPDATE monitor SET last_checked_at = ? WHERE id = ?').run('2026-12-31T10:00:00.000Z', monitor.id);
    let calls = 0;
    const scheduler = createScheduler({
      db,
      priceService: { async check() { calls += 1; return {}; } },
      now,
      logger: { error() {} },
    });
    const result = await scheduler.tick();
    assert.equal(calls, 0);
    assert.equal(result.checked, 0);
  } finally {
    closeDb(db);
  }
});
