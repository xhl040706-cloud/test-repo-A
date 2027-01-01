import test from 'node:test';
import assert from 'node:assert/strict';
import { todayKey, isValidDateKey } from '../server/utils/date.js';

test('todayKey 按 Asia/Shanghai 切日', () => {
  assert.equal(todayKey(new Date('2026-12-30T16:30:00Z')), '2026-12-31');
  assert.equal(todayKey(new Date('2026-12-31T15:59:00Z')), '2026-12-31');
});

test('isValidDateKey 校验真实日历日期', () => {
  assert.equal(isValidDateKey('2026-01-15'), true);
  assert.equal(isValidDateKey('2026-02-30'), false);
  assert.equal(isValidDateKey('2026-1-5'), false);
  assert.equal(isValidDateKey('not-a-date'), false);
});
