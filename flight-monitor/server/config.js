import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

function resolveDbPath(rawValue) {
  if (!rawValue) return path.join(ROOT_DIR, 'data', 'flights.db');
  if (rawValue === ':memory:') return ':memory:';
  return path.isAbsolute(rawValue) ? rawValue : path.resolve(ROOT_DIR, rawValue);
}

function numberFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export const config = {
  PORT: numberFromEnv('PORT', 3000),
  DB_PATH: resolveDbPath(process.env.DB_PATH),
  PRICE_PROVIDER: process.env.PRICE_PROVIDER || 'mock',
  SCHEDULER_POLL_MS: numberFromEnv('SCHEDULER_POLL_MS', 10000),
  WEBHOOK_TIMEOUT_MS: numberFromEnv('WEBHOOK_TIMEOUT_MS', 5000),
};

export const DEFAULTS = {
  cabin: 'economy',
  currency: 'CNY',
  interval_minutes: 30,
};
