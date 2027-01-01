import { withTransaction } from '../db.js';
import { NotFoundError } from './monitorService.js';
import { sendWebhook } from './notifier.js';

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderError';
    this.code = 'provider_error';
  }
}

function isValidQuote(quote) {
  if (!quote || typeof quote !== 'object') return false;
  if (typeof quote.price !== 'number' || !Number.isFinite(quote.price) || quote.price <= 0) return false;
  for (const key of ['airline', 'flightNo', 'departTime']) {
    if (typeof quote[key] !== 'string' || quote[key].trim() === '') return false;
  }
  return true;
}

function buildAlertMessage(monitor, price) {
  return `${monitor.origin}→${monitor.destination} ${monitor.depart_date} 价格 ${monitor.currency} ${price} 已低于目标价 ${monitor.currency} ${monitor.target_price}`;
}

export function createPriceService({
  db,
  provider,
  notifier = { sendWebhook },
  now = () => new Date(),
  retention = 200,
}) {
  const inflight = new Map();

  async function doCheck(monitorId) {
    const monitor = db.prepare('SELECT * FROM monitor WHERE id = ?').get(monitorId);
    if (!monitor) throw new NotFoundError();

    let quote;
    try {
      quote = await provider.fetchQuote({
        origin: monitor.origin,
        destination: monitor.destination,
        departDate: monitor.depart_date,
        cabin: monitor.cabin,
      });
    } catch (error) {
      throw new ProviderError(`价格数据源抓取失败: ${error?.message || error}`);
    }
    if (!isValidQuote(quote)) {
      throw new ProviderError('价格数据源返回结构不合法');
    }

    const timestamp = now().toISOString();
    const prevPrice = monitor.last_price;
    const price = quote.price;

    const txResult = withTransaction(db, () => {
      const snapshotResult = db.prepare(`
        INSERT INTO price_snapshot (monitor_id, price, airline, flight_no, depart_time, captured_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(monitorId, price, quote.airline, quote.flightNo, quote.departTime, timestamp);
      const snapshot = db.prepare('SELECT * FROM price_snapshot WHERE id = ?')
        .get(Number(snapshotResult.lastInsertRowid));

      db.prepare(`
        UPDATE monitor SET last_price = ?, last_checked_at = ?, updated_at = ? WHERE id = ?
      `).run(price, timestamp, timestamp, monitorId);

      db.prepare(`
        DELETE FROM price_snapshot
        WHERE monitor_id = ?
          AND id NOT IN (
            SELECT id FROM price_snapshot
            WHERE monitor_id = ?
            ORDER BY captured_at DESC, id DESC
            LIMIT ?
          )
      `).run(monitorId, monitorId, retention);

      const shouldAlert = price <= monitor.target_price
        && (prevPrice === null || prevPrice === undefined || prevPrice > monitor.target_price);

      let alert = null;
      if (shouldAlert) {
        const message = buildAlertMessage(monitor, price);
        const alertResult = db.prepare(`
          INSERT INTO alert (monitor_id, price, target_price, message, triggered_at, notified)
          VALUES (?, ?, ?, ?, ?, 0)
        `).run(monitorId, price, monitor.target_price, message, timestamp);
        alert = db.prepare('SELECT * FROM alert WHERE id = ?')
          .get(Number(alertResult.lastInsertRowid));
      }

      return { snapshot, alert };
    });

    let { snapshot, alert } = txResult;
    if (alert) {
      if (monitor.webhook_url) {
        const payload = {
          event: 'price_alert',
          monitor: {
            id: monitor.id,
            origin: monitor.origin,
            destination: monitor.destination,
            depart_date: monitor.depart_date,
            cabin: monitor.cabin,
            target_price: monitor.target_price,
            currency: monitor.currency,
          },
          price,
          target_price: monitor.target_price,
          message: alert.message,
          triggered_at: alert.triggered_at,
        };
        const ok = await notifier.sendWebhook(monitor.webhook_url, payload);
        const notified = ok ? 1 : 0;
        db.prepare('UPDATE alert SET notified = ? WHERE id = ?').run(notified, alert.id);
        alert = { ...alert, notified };
      } else {
        db.prepare('UPDATE alert SET notified = 1 WHERE id = ?').run(alert.id);
        alert = { ...alert, notified: 1 };
      }
    }

    const updatedMonitor = db.prepare('SELECT * FROM monitor WHERE id = ?').get(monitorId);
    return { monitor: updatedMonitor, snapshot, alert };
  }

  return {
    check(monitorId) {
      if (inflight.has(monitorId)) return inflight.get(monitorId);
      const promise = doCheck(monitorId).finally(() => {
        inflight.delete(monitorId);
      });
      inflight.set(monitorId, promise);
      return promise;
    },
  };
}
