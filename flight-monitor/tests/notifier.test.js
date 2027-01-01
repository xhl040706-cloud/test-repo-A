import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sendWebhook } from '../server/services/notifier.js';

function startReceiver(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/hook` });
    });
  });
}

test('Webhook 成功推送返回 true 并收到 JSON', async () => {
  let received = null;
  const { server, url } = await startReceiver((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received = { method: req.method, contentType: req.headers['content-type'], body: JSON.parse(body) };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  try {
    const payload = { event: 'price_alert', price: 680, message: '低价提醒' };
    const ok = await sendWebhook(url, payload, { timeoutMs: 2000 });
    assert.equal(ok, true);
    assert.equal(received.method, 'POST');
    assert.match(received.contentType, /application\/json/);
    assert.deepEqual(received.body, payload);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Webhook 返回 500 时返回 false 且不抛出', async () => {
  const { server, url } = await startReceiver((req, res) => {
    res.writeHead(500);
    res.end('error');
  });
  try {
    const ok = await sendWebhook(url, { a: 1 }, { timeoutMs: 2000 });
    assert.equal(ok, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Webhook 地址不可达返回 false', async () => {
  const ok = await sendWebhook('http://127.0.0.1:1/hook', { a: 1 }, { timeoutMs: 1000 });
  assert.equal(ok, false);
});

test('Webhook 超时返回 false 且耗时受控', async () => {
  const { server, url } = await startReceiver((req, res) => {
    setTimeout(() => {
      res.writeHead(200);
      res.end('late');
    }, 800);
  });
  try {
    const start = Date.now();
    const ok = await sendWebhook(url, { a: 1 }, { timeoutMs: 80 });
    const elapsed = Date.now() - start;
    assert.equal(ok, false);
    assert.ok(elapsed < 500, `超时耗时过长: ${elapsed}ms`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
