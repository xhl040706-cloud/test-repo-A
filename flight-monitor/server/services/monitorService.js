import { DEFAULTS } from '../config.js';
import { todayKey, isValidDateKey } from '../utils/date.js';

const CABINS = ['economy', 'business', 'first'];
const MONITOR_COLUMNS = [
  'origin',
  'destination',
  'depart_date',
  'return_date',
  'cabin',
  'target_price',
  'currency',
  'interval_minutes',
  'webhook_url',
  'active',
];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.code = 'invalid_input';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Monitor not found') {
    super(message);
    this.name = 'NotFoundError';
    this.code = 'not_found';
  }
}

function fail(message) {
  throw new ValidationError(message);
}

function normalizeActive(value) {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  fail('active 必须为 0/1 或布尔值');
}

function normalizeMonitorFields(raw, { today = todayKey() } = {}) {
  const origin = typeof raw.origin === 'string' ? raw.origin.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(origin)) fail('origin 必须为 3 位大写字母机场三字码');
  const destination = typeof raw.destination === 'string' ? raw.destination.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(destination)) fail('destination 必须为 3 位大写字母机场三字码');
  if (origin === destination) fail('origin 与 destination 不能相同');

  if (!isValidDateKey(raw.depart_date)) fail('depart_date 必须为合法的 YYYY-MM-DD 日期');
  if (raw.depart_date < today) fail('depart_date 不能早于今天');

  let returnDate = raw.return_date;
  if (returnDate === undefined || returnDate === null || returnDate === '') {
    returnDate = null;
  } else {
    if (!isValidDateKey(returnDate)) fail('return_date 必须为合法的 YYYY-MM-DD 日期');
    if (returnDate < raw.depart_date) fail('return_date 不能早于 depart_date');
  }

  const cabin = raw.cabin === undefined || raw.cabin === null || raw.cabin === ''
    ? DEFAULTS.cabin
    : raw.cabin;
  if (!CABINS.includes(cabin)) fail(`cabin 必须为 ${CABINS.join('/')} 之一`);

  if (raw.target_price === undefined || raw.target_price === null || raw.target_price === '') {
    fail('target_price 为必填且必须大于 0');
  }
  const targetPrice = typeof raw.target_price === 'number'
    ? raw.target_price
    : Number(String(raw.target_price).trim());
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) fail('target_price 必须为大于 0 的有限数值');

  const currencyRaw = raw.currency === undefined || raw.currency === null || raw.currency === ''
    ? DEFAULTS.currency
    : String(raw.currency).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyRaw)) fail('currency 必须为 3 位大写字母币种代码');

  const intervalRaw = raw.interval_minutes === undefined || raw.interval_minutes === null || raw.interval_minutes === ''
    ? DEFAULTS.interval_minutes
    : Number(raw.interval_minutes);
  if (!Number.isInteger(intervalRaw) || intervalRaw < 1) fail('interval_minutes 必须为大于等于 1 的整数');

  let webhookUrl = raw.webhook_url;
  if (webhookUrl === undefined || webhookUrl === null || webhookUrl === '') {
    webhookUrl = null;
  } else {
    if (typeof webhookUrl !== 'string') fail('webhook_url 必须为字符串');
    webhookUrl = webhookUrl.trim();
    if (webhookUrl.length === 0) {
      webhookUrl = null;
    } else {
      if (webhookUrl.length > 2048) fail('webhook_url 长度不能超过 2048');
      let parsed;
      try {
        parsed = new URL(webhookUrl);
      } catch {
        fail('webhook_url 必须为合法的 URL');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        fail('webhook_url 仅支持 http/https 协议');
      }
    }
  }

  const active = raw.active === undefined || raw.active === null ? 1 : normalizeActive(raw.active);

  return {
    origin,
    destination,
    depart_date: raw.depart_date,
    return_date: returnDate,
    cabin,
    target_price: targetPrice,
    currency: currencyRaw,
    interval_minutes: intervalRaw,
    webhook_url: webhookUrl,
    active,
  };
}

export function validateMonitorFields(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('请求体必须为 JSON 对象');
  }
  return normalizeMonitorFields(input, options);
}

function pickKnownFields(input) {
  const picked = {};
  for (const key of [...MONITOR_COLUMNS, 'check_now']) {
    if (Object.prototype.hasOwnProperty.call(input, key)) picked[key] = input[key];
  }
  return picked;
}

export function createMonitorService({ db, now = () => new Date() }) {
  const today = () => todayKey(now());

  return {
    list() {
      return db.prepare('SELECT * FROM monitor ORDER BY created_at DESC, id DESC').all();
    },

    get(id) {
      const row = db.prepare('SELECT * FROM monitor WHERE id = ?').get(id);
      if (!row) throw new NotFoundError();
      return row;
    },

    create(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        fail('请求体必须为 JSON 对象');
      }
      const fields = validateMonitorFields(pickKnownFields(input), { today: today() });
      const timestamp = now().toISOString();
      const result = db.prepare(`
        INSERT INTO monitor (${MONITOR_COLUMNS.join(', ')}, created_at, updated_at)
        VALUES (${MONITOR_COLUMNS.map(() => '?').join(', ')}, ?, ?)
      `).run(
        fields.origin,
        fields.destination,
        fields.depart_date,
        fields.return_date,
        fields.cabin,
        fields.target_price,
        fields.currency,
        fields.interval_minutes,
        fields.webhook_url,
        fields.active,
        timestamp,
        timestamp,
      );
      return db.prepare('SELECT * FROM monitor WHERE id = ?').get(Number(result.lastInsertRowid));
    },

    update(id, patch) {
      const existing = this.get(id);
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        fail('请求体必须为 JSON 对象');
      }
      const knownPatch = pickKnownFields(patch);
      delete knownPatch.check_now;
      // 仅合并补丁中出现的键，避免把默认值覆盖到现有记录上
      const merged = { ...existing };
      for (const key of Object.keys(knownPatch)) {
        merged[key] = knownPatch[key];
      }
      const fields = validateMonitorFields(merged, { today: today() });
      const timestamp = now().toISOString();
      db.prepare(`
        UPDATE monitor SET
          origin = ?, destination = ?, depart_date = ?, return_date = ?, cabin = ?,
          target_price = ?, currency = ?, interval_minutes = ?, webhook_url = ?, active = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        fields.origin,
        fields.destination,
        fields.depart_date,
        fields.return_date,
        fields.cabin,
        fields.target_price,
        fields.currency,
        fields.interval_minutes,
        fields.webhook_url,
        fields.active,
        timestamp,
        id,
      );
      return this.get(id);
    },

    remove(id) {
      this.get(id);
      const result = db.prepare('DELETE FROM monitor WHERE id = ?').run(id);
      return result.changes > 0;
    },
  };
}
