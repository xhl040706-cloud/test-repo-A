import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export function createDb(dbPath = config.DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  return db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS monitor (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      origin TEXT NOT NULL,
      destination TEXT NOT NULL,
      depart_date TEXT NOT NULL,
      return_date TEXT,
      cabin TEXT NOT NULL DEFAULT 'economy',
      target_price REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'CNY',
      interval_minutes INTEGER NOT NULL DEFAULT 30,
      webhook_url TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      last_price REAL,
      last_checked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS price_snapshot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id INTEGER NOT NULL REFERENCES monitor(id) ON DELETE CASCADE,
      price REAL NOT NULL,
      airline TEXT NOT NULL,
      flight_no TEXT NOT NULL,
      depart_time TEXT NOT NULL,
      captured_at TEXT NOT NULL
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_price_snapshot_monitor_time
      ON price_snapshot (monitor_id, captured_at);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS alert (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id INTEGER NOT NULL REFERENCES monitor(id) ON DELETE CASCADE,
      price REAL NOT NULL,
      target_price REAL NOT NULL,
      message TEXT NOT NULL,
      triggered_at TEXT NOT NULL,
      notified INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_alert_monitor_time
      ON alert (monitor_id, triggered_at);
  `);
  return db;
}

export function closeDb(db) {
  if (!db) return;
  try {
    db.close();
  } catch {
    // 已关闭的连接忽略
  }
}

export function withTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
