import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(PUBLIC_DIR, 'style.css'), 'utf8');
const appJs = fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8');

test('index.html 包含 DOM 契约要求的全部关键 id', () => {
  const ids = [
    'new-monitor-btn', 'monitor-list', 'empty-state', 'monitor-modal', 'form-title',
    'monitor-form', 'monitor-id-input', 'origin-input', 'destination-input', 'depart-date-input',
    'cabin-select', 'target-price-input', 'interval-input', 'webhook-input', 'check-now-checkbox',
    'save-btn', 'cancel-btn', 'form-error', 'detail-panel', 'detail-close-btn', 'detail-route',
    'detail-meta', 'detail-current-price', 'detail-target-price', 'detail-check-btn', 'detail-edit-btn',
    'detail-error', 'price-chart', 'history-tbody', 'alert-list', 'toast',
  ];
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`), `缺少 id="${id}"`);
  }
});

test('index.html 不含内联脚本与外部资源引用', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), '不应包含内联 script');
  assert.ok(!/\son(click|change|submit|input)=/i.test(html), '不应包含内联事件属性');
  assert.ok(!/(?:src|href)\s*=\s*["']https?:\/\//i.test(html), '不应引用外部网络资源');
});

test('style.css 定义 .hidden 且无外部资源引用', () => {
  assert.ok(/\.hidden\s*\{/.test(css));
  assert.ok(!/url\(\s*['"]?https?:/i.test(css));
  assert.ok(!/@import/i.test(css));
});

test('app.js 语法合法且不使用 innerHTML 拼接', () => {
  const check = spawnSync(process.execPath, ['--check', path.join(PUBLIC_DIR, 'app.js')], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.ok(!/innerHTML/.test(appJs), 'app.js 不应使用 innerHTML');
  assert.ok(appJs.includes('createElementNS'), '折线图应使用 createElementNS');
});
