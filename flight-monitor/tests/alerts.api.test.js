import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';
import { createMonitorService } from '../server/services/monitorService.js';
import { createPriceService } from '../server/services/priceService.js';
import { createApp } from '../server/index.js';

async function startApp({ provider, notifier } = {}) {
  const db = createDb(':memory:');
  initSchema(db);
  const now = () => new Date('2026-12-31T10:00:00.000Z');
  const monitorService = createMonitorService({ db, now });
  const priceService = createPriceService({
    db,
    provider: provider || {
      async fetchQuote() {
        return { price: 700, airline: '中国国航', flightNo: 'CA1234', departTime: '2027-01-15T09:00:00' };
      },
    },
    notifier: notifier || { sendWebhook: async () => true },
    now,
  });
  const app = createApp({ db, monitorService, priceService });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    db,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      closeDb(db);
    },
  };
}

async function req(baseUrl, method, path, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${baseUrl}${path}`, options);
  const json = await response.json();
  return { status: response.status, json };
}

const monitorBody = {
  origin: 'PEK',
  destination: 'SHA',
  depart_date: '2027-01-15',
  target_price: 800,
};

test('创建即检查、手动检查、历史、详情与 alerts 查询', async () => {
  const app = await startApp();
  try {
    const created = await req(app.baseUrl, 'POST', '/api/monitors', monitorBody);
    assert.equal(created.status, 201);
    assert.equal(created.json.data.last_price, 700);
    assert.equal(created.json.data.check_error, undefined);
    const id = created.json.data.id;

    const check = await req(app.baseUrl, 'POST', `/api/monitors/${id}/check`, {});
    assert.equal(check.status, 200);
    assert.equal(check.json.data.snapshot.price, 700);
    assert.equal(check.json.data.alert, null, '连续低位不重复提醒');

    const history = await req(app.baseUrl, 'GET', `/api/monitors/${id}/history?limit=1`);
    assert.equal(history.status, 200);
    assert.equal(history.json.data.length, 1);
    assert.equal(history.json.data[0].price, 700);

    const badLimit = await req(app.baseUrl, 'GET', `/api/monitors/${id}/history?limit=999`);
    assert.equal(badLimit.status, 400);
    assert.equal(badLimit.json.error.code, 'invalid_input');

    const detail = await req(app.baseUrl, 'GET', `/api/monitors/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.snapshots.length, 2);
    assert.equal(detail.json.data.alerts.length, 1);
    assert.equal(detail.json.data.alerts[0].message, 'PEK→SHA 2027-01-15 价格 CNY 700 已低于目标价 CNY 800');

    const alerts = await req(app.baseUrl, 'GET', `/api/alerts?monitor_id=${id}`);
    assert.equal(alerts.status, 200);
    assert.equal(alerts.json.data.length, 1);
    assert.equal(alerts.json.data[0].monitor_id, id);

    const badAlerts = await req(app.baseUrl, 'GET', `/api/alerts?monitor_id=abc`);
    assert.equal(badAlerts.status, 400);

    const missingHistory = await req(app.baseUrl, 'GET', '/api/monitors/9999/history');
    assert.equal(missingHistory.status, 404);
  } finally {
    await app.close();
  }
});

test('check_now=false 不立即检查；provider 失败返回 502 且无脏数据', async () => {
  const failingProvider = {
    async fetchQuote() {
      throw new Error('provider down');
    },
  };
  const app = await startApp({ provider: failingProvider });
  try {
    const created = await req(app.baseUrl, 'POST', '/api/monitors', { ...monitorBody, check_now: true });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.check_error.code, 'provider_error');
    assert.equal(created.json.data.last_price, null);
    const id = created.json.data.id;

    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM price_snapshot').get().c, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM alert').get().c, 0);

    const check = await req(app.baseUrl, 'POST', `/api/monitors/${id}/check`, {});
    assert.equal(check.status, 502);
    assert.equal(check.json.error.code, 'provider_error');
  } finally {
    await app.close();
  }
});
