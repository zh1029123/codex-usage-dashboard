import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { data, stateFile } from './config.mjs';

export function openStore(path = stateFile) {
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=10000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sample (
      account TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, used REAL NOT NULL,
      reset INTEGER NOT NULL, minutes INTEGER NOT NULL, cycle INTEGER NOT NULL,
      PRIMARY KEY (account, kind, at)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS sample_cycles ON sample(account,kind,cycle,at);
    CREATE TABLE IF NOT EXISTS notice (
      account TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL,
      body TEXT NOT NULL, PRIMARY KEY(account,key)
    ) WITHOUT ROWID;
  `);
  const get = db.prepare('SELECT body FROM state WHERE key=?');
  const set = db.prepare('INSERT INTO state VALUES (?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body');
  return {
    db,
    get: (key, fallback = null) => { const row = get.get(key); return row ? JSON.parse(row.body) : fallback; },
    set: (key, value) => { set.run(key, JSON.stringify(value)); },
    transaction(callback) {
      db.exec('BEGIN IMMEDIATE');
      try { callback(); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
