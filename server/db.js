import Database from 'better-sqlite3'

export const MAX = Number.MAX_SAFE_INTEGER

export function openDatabase(filename) {
  const db = new Database(filename, { timeout: 5000 })
  db.pragma('foreign_keys = ON')
  if (filename !== ':memory:') db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY CHECK (id BETWEEN 1 AND ${MAX}),
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
      balance INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND ${MAX}),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY CHECK (id BETWEEN 1 AND ${MAX}),
      from_account_id INTEGER NOT NULL REFERENCES accounts(id),
      to_account_id INTEGER NOT NULL REFERENCES accounts(id),
      amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND ${MAX}),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (from_account_id <> to_account_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT NOT NULL,
      operation_scope TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      response_status INTEGER NOT NULL CHECK (response_status BETWEEN 200 AND 299),
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (operation_scope, key)
    ) STRICT;
  `)
  return db
}
