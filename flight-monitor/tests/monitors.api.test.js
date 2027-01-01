import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';
import { createMonitorService } from '../server/services/monitorService.js';
import { createApp } from '../server/index.js';

async function startApp() {
  const db = createDb(':memory:');
  initSchema(db);
  const service = createMonitorService({ db, now: () => new Date('2026-12-31T10:00:00.000Z') });
  const app = createApp({ db, monitorService: service, priceService: null });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      closeDb(db);
    },
  };
}

async function req(baseUrl, method, path, body, rawBody) {
  const options = { method, headers: {} };
  if (rawBody !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = rawBody;
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${baseUrl}${path}`, options);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

const validBody = {
  origin: 'PEK',
  destination: 'SHA',
  depart_date: '2027-01-15',
  target_price: 800,
  check_now: false,
};

test('健康检查、创建、列表、详情、更新、删除完整流程', async () => {
  const app = await startApp();
  try {
    const health = await req(app.baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.json.data, { status: 'ok' });

    const created = await req(app.baseUrl, 'POST', '/api/monitors', validBody);
    assert.equal(created.status, 201);
    assert.equal(created.json.data.origin, 'PEK');
    assert.equal(created.json.data.cabin, 'economy');
    const id = created.json.data.id;

    const created2 = await req(app.baseUrl, 'POST', '/api/monitors', { ...validBody, origin: 'CAN' });
    assert.equal(created2.status, 201);

    const list = await req(app.baseUrl, 'GET', '/api/monitors');
    assert.equal(list.status, 200);
    assert.equal(list.json.data.length, 2);
    assert.equal(list.json.data[0].id, created2.json.data.id);

    const detail = await req(app.baseUrl, 'GET', `/api/monitors/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.id, id);
    assert.deepEqual(detail.json.data.snapshots, []);
    assert.deepEqual(detail.json.data.alerts, []);

    const patched = await req(app.baseUrl, 'PATCH', `/api/monitors/${id}`, { target_price: 650 });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.data.target_price, 650);

    const deleted = await req(app.baseUrl, 'DELETE', `/api/monitors/${id}`);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.json.data, { id, deleted: true });

    const afterDelete = await req(app.baseUrl, 'GET', `/api/monitors/${id}`);
    assert.equal(afterDelete.status, 404);
    assert.equal(afterDelete.json.error.code, 'not_found');
  } finally {
    await app.close();
  }
});

test('校验错误与非法请求返回统一错误结构', async () => {
  const app = await startApp();
  try {
    const bad = await req(app.baseUrl, 'POST', '/api/monitors', { ...validBody, origin: 'XX' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'invalid_input');
    assert.equal(typeof bad.json.error.message, 'string');

    const badId = await req(app.baseUrl, 'GET', '/api/monitors/abc');
    assert.equal(badId.status, 400);
    assert.equal(badId.json.error.code, 'invalid_input');

    const zeroId = await req(app.baseUrl, 'DELETE', '/api/monitors/0');
    assert.equal(zeroId.status, 400);

    const unknown = await req(app.baseUrl, 'GET', '/api/unknown');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'not_found');

    const badJson = await req(app.baseUrl, 'POST', '/api/monitors', undefined, '{bad json');
    assert.equal(badJson.status, 400);
    assert.equal(badJson.json.error.code, 'invalid_input');
  } finally {
    await app.close();
  }
});

test('静态首页可访问', async () => {
  const app = await startApp();
  try {
    const index = await fetch(`${app.baseUrl}/`);
    assert.equal(index.status, 200);
    const html = await index.text();
    assert.ok(html.includes('id="monitor-list"'));
  } finally {
    await app.close();
  }
});
