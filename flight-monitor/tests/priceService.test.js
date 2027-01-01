import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';
import { createMonitorService } from '../server/services/monitorService.js';
import { createPriceService } from '../server/services/priceService.js';

function setup({ provider, notifier, retention } = {}) {
  const db = createDb(':memory:');
  initSchema(db);
  const now = () => new Date('2026-12-31T10:00:00.000Z');
  const monitorService = createMonitorService({ db, now });
  const monitor = monitorService.create({
    origin: 'PEK',
    destination: 'SHA',
    depart_date: '2027-01-15',
    target_price: 800,
    webhook_url: null,
  });
  const priceService = createPriceService({
    db,
    provider,
    notifier: notifier || { sendWebhook: async () => true },
    now,
    ...(retention ? { retention } : {}),
  });
  return { db, monitor, priceService };
}

function sequenceProvider(prices) {
  const quotes = prices.map((price, index) => ({
    price,
    airline: '中国国航',
    flightNo: `CA10${index}`,
    departTime: '2027-01-15T09:00:00',
  }));
  let i = 0;
  return {
    calls: 0,
    async fetchQuote() {
      this.calls += 1;
      return quotes[Math.min(i++, quotes.length - 1)];
    },
  };
}

test('首次检查生成快照并更新 monitor', async () => {
  const provider = sequenceProvider([900]);
  const { db, monitor, priceService } = setup({ provider });
  try {
    const result = await priceService.check(monitor.id);
    assert.equal(result.snapshot.price, 900);
    assert.equal(result.monitor.last_price, 900);
    assert.equal(result.monitor.last_checked_at, '2026-12-31T10:00:00.000Z');
    assert.equal(result.alert, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM price_snapshot WHERE monitor_id = ?').get(monitor.id).c, 1);
  } finally {
    closeDb(db);
  }
});

test('提醒触发：首次即达标、连续低位不重复、回升再跌破重新提醒', async () => {
  const provider = sequenceProvider([700, 650, 900, 750]);
  const { db, monitor, priceService } = setup({ provider });
  try {
    const r1 = await priceService.check(monitor.id);
    assert.ok(r1.alert, '首次 price <= target 应触发提醒');
    assert.equal(r1.alert.price, 700);
    assert.equal(r1.alert.target_price, 800);
    assert.equal(r1.alert.message, 'PEK→SHA 2027-01-15 价格 CNY 700 已低于目标价 CNY 800');
    assert.equal(r1.alert.notified, 1, '未配置 Webhook 记 1');

    const r2 = await priceService.check(monitor.id);
    assert.equal(r2.alert, null, '连续低位不重复提醒');

    const r3 = await priceService.check(monitor.id);
    assert.equal(r3.alert, null, '价格高于目标价不提醒');

    const r4 = await priceService.check(monitor.id);
    assert.ok(r4.alert, '回升后再次跌破重新提醒');
  } finally {
    closeDb(db);
  }
});

test('价格等于目标价视为达到并触发提醒', async () => {
  const provider = sequenceProvider([800]);
  const { db, monitor, priceService } = setup({ provider });
  try {
    const result = await priceService.check(monitor.id);
    assert.ok(result.alert);
  } finally {
    closeDb(db);
  }
});

test('Webhook 成功/失败均不影响快照与返回', async () => {
  for (const [okValue, expectedNotified] of [[true, 1], [false, 0]]) {
    const provider = sequenceProvider([600]);
    let sentPayload = null;
    const notifier = {
      async sendWebhook(url, payload) {
        sentPayload = { url, payload };
        return okValue;
      },
    };
    const { db, monitor, priceService } = setup({ provider, notifier });
    try {
      db.prepare('UPDATE monitor SET webhook_url = ? WHERE id = ?').run('https://example.com/hook', monitor.id);
      const result = await priceService.check(monitor.id);
      assert.equal(result.snapshot.price, 600);
      assert.ok(result.alert);
      assert.equal(result.alert.notified, expectedNotified);
      assert.equal(sentPayload.url, 'https://example.com/hook');
      assert.equal(sentPayload.payload.event, 'price_alert');
      assert.equal(sentPayload.payload.monitor.id, monitor.id);
      assert.equal(sentPayload.payload.price, 600);
      assert.equal(sentPayload.payload.target_price, 800);
      assert.equal(typeof sentPayload.payload.triggered_at, 'string');
    } finally {
      closeDb(db);
    }
  }
});

test('数据源抛错时不写脏数据并抛 provider_error', async () => {
  const provider = { async fetchQuote() { throw new Error('upstream down'); } };
  const { db, monitor, priceService } = setup({ provider });
  try {
    await assert.rejects(
      () => priceService.check(monitor.id),
      (error) => error.code === 'provider_error',
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM price_snapshot').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM alert').get().c, 0);
    const row = db.prepare('SELECT * FROM monitor WHERE id = ?').get(monitor.id);
    assert.equal(row.last_price, null);
    assert.equal(row.last_checked_at, null);
  } finally {
    closeDb(db);
  }
});

test('quote 结构非法按 provider_error 处理', async () => {
  const provider = { async fetchQuote() { return { price: -1, airline: '', flightNo: 'CA1', departTime: '' }; } };
  const { db, monitor, priceService } = setup({ provider });
  try {
    await assert.rejects(
      () => priceService.check(monitor.id),
      (error) => error.code === 'provider_error',
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM price_snapshot').get().c, 0);
  } finally {
    closeDb(db);
  }
});

test('保留条数裁剪仅保留最新快照', async () => {
  const provider = sequenceProvider([500, 600, 700, 800, 900]);
  const { db, monitor, priceService } = setup({ provider, retention: 3 });
  try {
    for (let i = 0; i < 5; i += 1) {
      await priceService.check(monitor.id);
    }
    const rows = db.prepare('SELECT price FROM price_snapshot WHERE monitor_id = ? ORDER BY id ASC').all(monitor.id);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.price), [700, 800, 900]);
  } finally {
    closeDb(db);
  }
});

test('并发 check 同一任务只调用一次 provider 且结果一致', async () => {
  let calls = 0;
  const provider = {
    async fetchQuote() {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { price: 666, airline: '东方航空', flightNo: 'MU1234', departTime: '2027-01-15T10:00:00' };
    },
  };
  const { db, monitor, priceService } = setup({ provider });
  try {
    const [a, b] = await Promise.all([priceService.check(monitor.id), priceService.check(monitor.id)]);
    assert.equal(calls, 1);
    assert.equal(a.snapshot.id, b.snapshot.id);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM price_snapshot').get().c, 1);
  } finally {
    closeDb(db);
  }
});

test('不存在的任务抛 NotFoundError', async () => {
  const provider = sequenceProvider([500]);
  const { db, priceService } = setup({ provider });
  try {
    await assert.rejects(
      () => priceService.check(99999),
      (error) => error.code === 'not_found',
    );
  } finally {
    closeDb(db);
  }
});
