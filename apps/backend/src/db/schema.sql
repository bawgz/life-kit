-- life-kit workout tracker/planner schema.
-- JSON columns (target_extra, extra) are stored as TEXT and (de)serialized
-- in application code. Item names are freeform text, not a normalized
-- exercise library.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  kind TEXT, -- workout family, e.g. 'upper' | 'legs' (nullable)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  exercise_type TEXT NOT NULL DEFAULT 'weighted' CHECK (exercise_type IN ('weighted', 'bodyweight', 'timed')),
  order_index INTEGER NOT NULL,
  notes TEXT,
  range_min INTEGER, -- progression range: reps, or seconds for timed (null = derive)
  range_max INTEGER,
  progress_note TEXT -- why the targets last changed, written by the progression engine
);

CREATE INDEX IF NOT EXISTS idx_plan_items_plan ON plan_items(plan_id);

CREATE TABLE IF NOT EXISTS plan_item_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_item_id INTEGER NOT NULL REFERENCES plan_items(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL,
  target_reps INTEGER,
  target_weight REAL,
  target_duration_seconds INTEGER,
  target_distance_meters REAL,
  target_extra TEXT -- JSON object
);

CREATE INDEX IF NOT EXISTS idx_plan_item_sets_plan_item ON plan_item_sets(plan_item_id);

CREATE TABLE IF NOT EXISTS scheduled_workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  scheduled_date TEXT NOT NULL, -- ISO date, e.g. 2026-09-22
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'skipped')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scheduled_workouts_date ON scheduled_workouts(scheduled_date);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scheduled_workout_id INTEGER REFERENCES scheduled_workouts(id) ON DELETE SET NULL,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  notes TEXT,
  pain_during INTEGER, -- knee pain 0-10 (leg days)
  pain_after INTEGER,
  pain_next_morning INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date);

CREATE TABLE IF NOT EXISTS session_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  exercise_type TEXT NOT NULL DEFAULT 'weighted' CHECK (exercise_type IN ('weighted', 'bodyweight', 'timed')),
  order_index INTEGER NOT NULL,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_session_items_session ON session_items(session_id);

CREATE TABLE IF NOT EXISTS session_item_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_item_id INTEGER NOT NULL REFERENCES session_items(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL,
  reps INTEGER,
  weight REAL,
  duration_seconds INTEGER,
  distance_meters REAL,
  extra TEXT, -- JSON object, e.g. {"rpe": 8, "inclinePercent": 5}
  completed_at TEXT,
  -- target snapshot copied from the plan when the session was started
  target_reps INTEGER,
  target_weight REAL,
  target_duration_seconds INTEGER,
  target_distance_meters REAL
);

CREATE INDEX IF NOT EXISTS idx_session_item_sets_session_item ON session_item_sets(session_item_id);

-- Browser logins (not workout sessions). See src/auth/sessions.ts.
CREATE TABLE IF NOT EXISTS login_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL -- epoch milliseconds
);

-- Answers to POSTs sent with an Idempotency-Key, so a retry after a dropped
-- connection gets the first answer instead of adding a duplicate.
-- See src/middleware/idempotency.ts.
CREATE TABLE IF NOT EXISTS idempotent_responses (
  key TEXT PRIMARY KEY,
  status INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL -- epoch milliseconds
);
