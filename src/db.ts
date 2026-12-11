import { DatabaseSync } from 'node:sqlite';

/** Opens (or creates) the SQLite database and applies the schema. */
export function openDatabase(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS events (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      venue       TEXT NOT NULL,
      starts_at   TEXT NOT NULL,
      capacity    INTEGER NOT NULL CHECK (capacity > 0),
      booked      INTEGER NOT NULL DEFAULT 0 CHECK (booked >= 0 AND booked <= capacity),
      version     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events (starts_at, id);

    CREATE TABLE IF NOT EXISTS bookings (
      id             TEXT PRIMARY KEY,
      event_id       TEXT NOT NULL REFERENCES events (id),
      customer_email TEXT NOT NULL,
      seats          INTEGER NOT NULL CHECK (seats > 0),
      status         TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
      created_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings (event_id);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key           TEXT NOT NULL,
      scope         TEXT NOT NULL,
      request_hash  TEXT NOT NULL,
      status_code   INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at    TEXT NOT NULL,
      PRIMARY KEY (key, scope)
    );
  `);
  return db;
}

/** Runs fn inside a transaction, rolling back if it throws. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
