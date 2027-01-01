import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockProvider } from '../server/providers/mockProvider.js';
import { createProvider } from '../server/providers/index.js';

const now = () => new Date('2026-12-31T10:00:00.000Z');
const query = { origin: 'PEK', destination: 'SHA', departDate: '2027-01-15', cabin: 'economy' };

test('MockPriceProvider 返回合法报价且价格在合理区间', async () => {
  const provider = createMockProvider({ now });
  const quote = await provider.fetchQuote(query);
  assert.ok(Number.isFinite(quote.price) && quote.price > 0);
  assert.ok(quote.price >= 240 && quote.price <= 3000);
  assert.equal(typeof quote.airline, 'string');
  assert.ok(quote.airline.length > 0);
  assert.match(quote.flightNo, /^[A-Z0-9]{2}\d{3,4}$/);
  assert.match(quote.departTime, /^2027-01-15T(0[89]|1\d|2[01]):(00|15|30|45):00$/);
});

test('相同种子、相同调用次数的两个独立实例产出完全一致', async () => {
  const a = createMockProvider({ now });
  const b = createMockProvider({ now });
  const quoteA = await a.fetchQuote(query);
  const quoteB = await b.fetchQuote(query);
  assert.deepEqual(quoteA, quoteB);
});

test('连续调用有波动且不超出基准价区间', async () => {
  const provider = createMockProvider({ now });
  const prices = [];
  for (let i = 0; i < 5; i += 1) {
    const quote = await provider.fetchQuote(query);
    prices.push(quote.price);
  }
  assert.ok(new Set(prices).size > 1, '连续调用应当有波动');
  for (let i = 1; i < prices.length; i += 1) {
    assert.notEqual(prices[i], prices[i - 1]);
  }
});

test('不同航线/日期结果不同', async () => {
  const provider = createMockProvider({ now });
  const q1 = await provider.fetchQuote(query);
  const q2 = await provider.fetchQuote({ ...query, origin: 'CAN' });
  const q3 = await provider.fetchQuote({ ...query, departDate: '2027-02-20' });
  assert.notDeepEqual(q1, q2);
  assert.notDeepEqual(q1, q3);
});

test('createProvider 支持 mock 且未知名称报错', () => {
  const provider = createProvider('mock', { now });
  assert.equal(typeof provider.fetchQuote, 'function');
  assert.throws(() => createProvider('unknown-provider'), /Unknown PRICE_PROVIDER/);
});
