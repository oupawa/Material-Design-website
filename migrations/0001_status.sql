-- Sonetto_Library Personal Status System (/status)
-- Cloudflare D1 Schema (SQLite) — Free tier compatible, idempotent migration.

CREATE TABLE IF NOT EXISTS status_notice (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  text TEXT NOT NULL,
  until_ms INTEGER,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS status_place (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lat_cell REAL NOT NULL,
  lon_cell REAL NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS status_visibility (
  section TEXT PRIMARY KEY,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS status_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS health_daily (
  date TEXT PRIMARY KEY,
  steps INTEGER,
  sleep_minutes INTEGER,
  exercise_minutes INTEGER,
  resting_hr REAL,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS health_sleep_stages (
  date TEXT PRIMARY KEY,
  stages_json TEXT NOT NULL CHECK (json_valid(stages_json)),
  total_minutes INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS health_heart_rate (
  bucket_start INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  avg_bpm REAL NOT NULL,
  min_bpm REAL NOT NULL,
  max_bpm REAL NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_health_hr_date ON health_heart_rate (date);

CREATE TABLE IF NOT EXISTS presence_daily_summary (
  date TEXT PRIMARY KEY,
  apps_json TEXT NOT NULL CHECK (json_valid(apps_json)),
  active_minutes INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
