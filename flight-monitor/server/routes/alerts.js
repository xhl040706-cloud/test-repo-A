import express from 'express';
import { ValidationError } from '../services/monitorService.js';

function parsePositiveInt(raw, fieldName) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new ValidationError(`${fieldName} 必须为正整数`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ValidationError(`${fieldName} 必须为正整数`);
  }
  return value;
}

function parseLimit(raw, defaultValue, min, max) {
  if (raw === undefined || raw === '') return defaultValue;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new ValidationError(`limit 必须为 ${min}-${max} 的整数`);
  }
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < min || limit > max) {
    throw new ValidationError(`limit 必须为 ${min}-${max} 的整数`);
  }
  return limit;
}

export function createAlertsRouter({ db }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const limit = parseLimit(req.query.limit, 50, 1, 200);
    if (req.query.monitor_id !== undefined && req.query.monitor_id !== '') {
      const monitorId = parsePositiveInt(req.query.monitor_id, 'monitor_id');
      const rows = db.prepare(`
        SELECT * FROM alert
        WHERE monitor_id = ?
        ORDER BY triggered_at DESC, id DESC
        LIMIT ?
      `).all(monitorId, limit);
      return res.json({ data: rows });
    }
    const rows = db.prepare(`
      SELECT * FROM alert
      ORDER BY triggered_at DESC, id DESC
      LIMIT ?
    `).all(limit);
    return res.json({ data: rows });
  });

  return router;
}
