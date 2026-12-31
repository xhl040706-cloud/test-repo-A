import { config } from '../config.js';

export function createScheduler({
  db,
  priceService,
  pollMs = config.SCHEDULER_POLL_MS,
  now = () => new Date(),
  logger = console,
}) {
  let timer = null;
  let ticking = false;
  let currentTick = null;

  function isDue(monitor, nowMs) {
    if (monitor.last_checked_at === null || monitor.last_checked_at === undefined) return true;
    const last = Date.parse(monitor.last_checked_at);
    if (!Number.isFinite(last)) return true;
    return nowMs - last >= monitor.interval_minutes * 60000;
  }

  async function runTick() {
    const nowMs = now().getTime();
    const activeMonitors = db.prepare('SELECT * FROM monitor WHERE active = 1').all();
    const due = activeMonitors.filter((monitor) => isDue(monitor, nowMs));
    let checked = 0;
    let failed = 0;
    for (const monitor of due) {
      try {
        await priceService.check(monitor.id);
        checked += 1;
      } catch (error) {
        failed += 1;
        logger.error(`[scheduler] 任务 ${monitor.id} 检查失败: ${error?.message || error}`);
      }
    }
    return { checked, failed };
  }

  async function tick() {
    if (ticking) return { skipped: true };
    ticking = true;
    currentTick = runTick();
    try {
      return await currentTick;
    } finally {
      ticking = false;
      currentTick = null;
    }
  }

  return {
    tick,
    start() {
      if (timer) return;
      tick();
      timer = setInterval(() => {
        tick();
      }, pollMs);
    },
    async stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (currentTick) {
        try {
          await currentTick;
        } catch {
          // tick 内部已捕获单任务错误，此处兜底
        }
      }
    },
  };
}
