import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readScripts() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  return pkg.scripts ?? {};
}

test('package.json 的 test 脚本使用 node --test 且不把裸目录当模块入口', () => {
  const { test: testScript } = readScripts();
  assert.ok(testScript, 'package.json 必须定义 test 脚本');
  assert.match(testScript, /(^|\s)node\s+--test(\s|$)/);
  assert.doesNotMatch(
    testScript,
    /--test\s+tests\/?\s*$/,
    'node --test 后直接跟目录在 Node 24 会被当作模块解析，应去掉目录参数或改为 glob',
  );
  assert.match(
    testScript,
    /--test(\s|$).*\.test\.js|--test\s*$/,
    '应通过 glob 显式指定测试文件，或省略参数由 node --test 自动发现',
  );
});

test('package.json 的 start 脚本指向服务端入口', () => {
  const { start: startScript } = readScripts();
  assert.ok(startScript, 'package.json 必须定义 start 脚本');
  assert.match(startScript, /node\s+server\/index\.js/);
});
