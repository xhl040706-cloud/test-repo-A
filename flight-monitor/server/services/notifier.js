import { config } from '../config.js';

export async function sendWebhook(
  url,
  payload,
  { timeoutMs = config.WEBHOOK_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response || typeof response.status !== 'number') return false;
    return response.status >= 200 && response.status < 300;
  } catch (error) {
    console.error(`[notifier] webhook 推送失败: ${error?.message || error}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}
