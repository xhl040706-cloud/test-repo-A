import express from 'express';
import { ValidationError, NotFoundError } from '../services/monitorService.js';

function parseId(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new ValidationError('id 必须为正整数');
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ValidationError('id 必须为正整数');
  }
  return id;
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

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function createMonitorsRouter({ db, monitorService, priceService }) {
  const router = express.Router();

  router.post('/', asyncHandler(async (req, res) => {
    const body = req.body;
    const checkNow = !(body && typeof body === 'object' && body.check_now === false);
    let monitor = monitorService.create(body);
    if (checkNow && priceService) {
      try {
        const result = await priceService.check(monitor.id);
        monitor = result.monitor;
      } catch (error) {
        if (error?.code === 'provider_error') {
          monitor = { ...monitor, check_error: { code: 'provider_error', message: error.message } };
        } else if (!(error instanceof NotFoundError)) {
          throw error;
        }
      }
    }
    res.status(201).json({ data: monitor });
  }));

  router.get('/', (req, res) => {
    res.json({ data: monitorService.list() });
  });

  router.get('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const monitor = monitorService.get(id);
    const snapshots = db.prepare(`
      SELECT * FROM (
        SELECT * FROM price_snapshot
        WHERE monitor_id = ?
        ORDER BY captured_at DESC, id DESC
        LIMIT 30
      ) ORDER BY captured_at ASC, id ASC
    `).all(id);
    const alerts = db.prepare(`
      SELECT * FROM alert
      WHERE monitor_id = ?
      ORDER BY triggered_at DESC, id DESC
      LIMIT 50
    `).all(id);
    res.json({ data: { ...monitor, snapshots, alerts } });
  });

  router.patch('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const monitor = monitorService.update(id, req.body);
    res.json({ data: monitor });
  });

  router.delete('/:id', (req, res) => {
    const id = parseId(req.params.id);
    monitorService.remove(id);
    res.json({ data: { id, deleted: true } });
  });

  router.post('/:id/check', asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!priceService) throw new Error('priceService 未配置');
    const result = await priceService.check(id);
    res.json({ data: { monitor: result.monitor, snapshot: result.snapshot, alert: result.alert } });
  }));

  router.get('/:id/history', (req, res) => {
    const id = parseId(req.params.id);
    monitorService.get(id);
    const limit = parseLimit(req.query.limit, 30, 1, 200);
    const rows = db.prepare(`
      SELECT * FROM (
        SELECT * FROM price_snapshot
        WHERE monitor_id = ?
        ORDER BY captured_at DESC, id DESC
        LIMIT ?
      ) ORDER BY captured_at ASC, id ASC
    `).all(id, limit);
    res.json({ data: rows });
  });

  return router;
}
