import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  // Amounts are integer cents. Positive = money out, negative = money in (Plaid's convention).
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY, institution TEXT NOT NULL, token TEXT NOT NULL,
      cursor TEXT, error TEXT, synced_at TEXT);
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, item_id TEXT REFERENCES items(id) ON DELETE CASCADE,
      name TEXT NOT NULL, mask TEXT, type TEXT, balance INTEGER, source TEXT NOT NULL, credit_limit INTEGER);
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      date TEXT NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL,
      category TEXT NOT NULL, user_category TEXT, pending INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);
    CREATE TABLE IF NOT EXISTS budgets (category TEXT PRIMARY KEY, amount INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scores (
      date TEXT NOT NULL, source TEXT NOT NULL, score INTEGER NOT NULL, PRIMARY KEY (date, source));
    CREATE TABLE IF NOT EXISTS rules (name TEXT PRIMARY KEY, category TEXT NOT NULL);
  `);
  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
