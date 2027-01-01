import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, ROOT_DIR } from './config.js';
import { createDb, initSchema, closeDb } from './db.js';
import { createMonitorService } from './services/monitorService.js';
import { createPriceService } from './services/priceService.js';
import { createScheduler } from './services/scheduler.js';
import { createProvider } from './providers/index.js';
import { createMonitorsRouter } from './routes/monitors.js';
import { createAlertsRouter } from './routes/alerts.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

export function createApp({ db, monitorService, priceService }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.use('/api/monitors', createMonitorsRouter({ db, monitorService, priceService }));
  app.use('/api/alerts', createAlertsRouter({ db }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: '接口不存在' } });
  });

  app.use(express.static(PUBLIC_DIR));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_input', message: '请求体不是合法的 JSON' } });
    }
    if (err?.code === 'invalid_input') {
      return res.status(400).json({ error: { code: 'invalid_input', message: err.message } });
    }
    if (err?.code === 'not_found') {
      return res.status(404).json({ error: { code: 'not_found', message: err.message || '资源不存在' } });
    }
    if (err?.code === 'provider_error') {
      return res.status(502).json({ error: { code: 'provider_error', message: err.message } });
    }
    console.error('[server] 未处理异常:', err);
    return res.status(500).json({ error: { code: 'internal_error', message: '服务器内部错误' } });
  });

  return app;
}

export function startServer(overrides = {}) {
  const port = overrides.port ?? config.PORT;
  const db = overrides.db ?? createDb(config.DB_PATH);
  initSchema(db);
  const now = overrides.now ?? (() => new Date());
  const provider = overrides.provider ?? createProvider(config.PRICE_PROVIDER, { now });
  const notifier = overrides.notifier;
  const priceService = overrides.priceService ?? createPriceService({
    db,
    provider,
    now,
    ...(notifier ? { notifier } : {}),
  });
  const monitorService = overrides.monitorService ?? createMonitorService({ db, now });
  const app = createApp({ db, monitorService, priceService });
  const scheduler = overrides.scheduler ?? createScheduler({
    db,
    priceService,
    pollMs: overrides.pollMs ?? config.SCHEDULER_POLL_MS,
    now,
  });

  const server = app.listen(port, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`[flight-monitor] 服务已启动: http://localhost:${actualPort}`);
    scheduler.start();
  });

  let closing = false;
  function close() {
    if (closing) return Promise.resolve();
    closing = true;
    return new Promise((resolve) => {
      Promise.resolve(scheduler.stop())
        .catch(() => {})
        .then(() => {
          server.close(() => {
            closeDb(db);
            resolve();
          });
        });
    });
  }

  function handleSignal(signal) {
    console.log(`[flight-monitor] 收到 ${signal}，正在关闭...`);
    close().then(() => process.exit(0));
  }

  if (!overrides.noSignals) {
    process.on('SIGINT', handleSignal);
    process.on('SIGTERM', handleSignal);
  }

  return { app, server, db, scheduler, monitorService, priceService, close };
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  startServer();
}
