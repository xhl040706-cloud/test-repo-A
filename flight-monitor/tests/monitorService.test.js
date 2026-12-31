import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, initSchema, closeDb } from '../server/db.js';
import { createMonitorService, ValidationError, NotFoundError } from '../server/services/monitorService.js';

const FIXED_NOW = () => new Date('2026-12-31T10:00:00.000Z');

function setup() {
  const db = createDb(':memory:');
  initSchema(db);
  const service = createMonitorService({ db, now: FIXED_NOW });
  return { db, service };
}

function validInput(overrides = {}) {
  return {
    origin: 'pek',
    destination: 'sha',
    depart_date: '2027-01-15',
    target_price: 800,
    ...overrides,
  };
}

test('创建合法任务并填充默认值、归一化字段', () => {
  const { db, service } = setup();
  try {
    const monitor = service.create(validInput({ check_now: true, unknown_field: 'x' }));
    assert.equal(monitor.origin, 'PEK');
    assert.equal(monitor.destination, 'SHA');
    assert.equal(monitor.cabin, 'economy');
    assert.equal(monitor.currency, 'CNY');
    assert.equal(monitor.interval_minutes, 30);
    assert.equal(monitor.active, 1);
    assert.equal(monitor.webhook_url, null);
    assert.equal(monitor.created_at, '2026-12-31T10:00:00.000Z');
    assert.equal(monitor.last_price, null);
    assert.equal(monitor.check_now, undefined);
  } finally {
    closeDb(db);
  }
});

test('校验非法输入', () => {
  const { db, service } = setup();
  try {
    const cases = [
      { origin: 'PE', destination: 'SHA', depart_date: '2027-01-15', target_price: 800 },
      { origin: 'PEK', destination: 'PEK', depart_date: '2027-01-15', target_price: 800 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2026-12-30', target_price: 800 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-02-30', target_price: 800 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 0 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: -5 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, interval_minutes: 0 },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, cabin: 'vip' },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, webhook_url: 'javascript:alert(1)' },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, webhook_url: 'ftp://example.com/hook' },
      { origin: 'PEK', destination: 'SHA', depart_date: '2027-01-15', target_price: 800, return_date: '2027-01-01' },
    ];
    for (const input of cases) {
      assert.throws(() => service.create(input), ValidationError, JSON.stringify(input));
    }
  } finally {
    closeDb(db);
  }
});

test('webhook 空串归一为 null，合法地址保留', () => {
  const { db, service } = setup();
  try {
    const a = service.create(validInput({ webhook_url: '' }));
    assert.equal(a.webhook_url, null);
    const b = service.create(validInput({ webhook_url: 'https://example.com/hook' }));
    assert.equal(b.webhook_url, 'https://example.com/hook');
  } finally {
    closeDb(db);
  }
});

test('PATCH 局部更新、合并校验并刷新 updated_at；未知字段忽略', () => {
  const { db, service } = setup();
  try {
    let tick = 0;
    const svc = createMonitorService({ db, now: () => new Date(Date.UTC(2026, 11, 31, 10, 0, tick)) });
    const created = svc.create(validInput());
    tick = 5;
    const updated = svc.update(created.id, { target_price: 600, interval_minutes: 10, foo: 'bar' });
    assert.equal(updated.target_price, 600);
    assert.equal(updated.interval_minutes, 10);
    assert.equal(updated.origin, 'PEK');
    assert.equal(updated.updated_at, '2026-12-31T10:00:05.000Z');
    assert.equal(updated.created_at, '2026-12-31T10:00:00.000Z');
    assert.throws(() => svc.update(created.id, { target_price: -1 }), ValidationError);
    assert.throws(() => svc.update(9999, { target_price: 100 }), NotFoundError);
  } finally {
    closeDb(db);
  }
});

test('列表排序、删除与不存在时抛 NotFound', () => {
  const { db } = setup();
  try {
    let tick = 0;
    const svc = createMonitorService({ db, now: () => new Date(Date.UTC(2026, 11, 31, 10, 0, tick)) });
    const first = svc.create(validInput());
    tick = 1;
    const second = svc.create(validInput({ origin: 'CAN', destination: 'PEK' }));
    const list = svc.list();
    assert.deepEqual(list.map((m) => m.id), [second.id, first.id]);
    assert.equal(svc.remove(first.id), true);
    assert.throws(() => svc.get(first.id), NotFoundError);
    assert.throws(() => svc.remove(first.id), NotFoundError);
  } finally {
    closeDb(db);
  }
});
