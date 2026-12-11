-- Modelora schema, version 1 (MODELORA.md 9.3).
-- Every table is STRICT, so a value of the wrong type is an error instead of a silent conversion.

-- The append-only event log. The source of truth (9.1).
CREATE TABLE events (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT    NOT NULL UNIQUE,
  hour_id        TEXT    NOT NULL,
  at             TEXT    NOT NULL,
  type           TEXT    NOT NULL,
  schema_version INTEGER NOT NULL,
  rules_version  TEXT    NOT NULL,
  causes         TEXT    NOT NULL,
  payload        TEXT    NOT NULL
) STRICT;

CREATE INDEX events_by_hour ON events (hour_id, seq);
CREATE INDEX events_by_type ON events (type, hour_id, seq);

-- No updates, no deletes, enforced by the database itself.
CREATE TRIGGER events_reject_update
BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'events is append-only: updates are not allowed');
END;

CREATE TRIGGER events_reject_delete
BEFORE DELETE ON events
BEGIN
  SELECT RAISE(ABORT, 'events is append-only: deletes are not allowed');
END;

-- One row per hour id. The primary key makes ticks idempotent (7.9).
CREATE TABLE ticks (
  hour_id      TEXT    PRIMARY KEY,
  status       TEXT    NOT NULL CHECK (status IN ('started', 'completed')),
  seed         TEXT    NOT NULL,
  event_count  INTEGER NOT NULL CHECK (event_count >= 0),
  started_at   TEXT    NOT NULL,
  completed_at TEXT
) STRICT;

-- Full state snapshots, one per town day, plus the genesis state.
CREATE TABLE checkpoints (
  hour_id    TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL,
  state      TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

-- Raw feed item ids and metadata, for de-duplication (6.1).
CREATE TABLE feed_items (
  id            TEXT    PRIMARY KEY,
  source_id     TEXT    NOT NULL,
  title         TEXT    NOT NULL,
  url           TEXT,
  domain        TEXT,
  points        INTEGER NOT NULL,
  published_at  TEXT    NOT NULL,
  first_seen_at TEXT    NOT NULL
) STRICT;

CREATE INDEX feed_items_by_source ON feed_items (source_id, first_seen_at);

-- Makers, model lines and generations, and institutions (6.2).
CREATE TABLE registry_entities (
  id       TEXT PRIMARY KEY,
  kind     TEXT NOT NULL CHECK (kind IN ('house', 'model', 'institution')),
  status   TEXT NOT NULL CHECK (status IN ('registered', 'citizen', 'retired')),
  house_id TEXT,
  body     TEXT NOT NULL
) STRICT;

-- Names the registry answers to: catalog ids, variants, nicknames.
CREATE TABLE registry_aliases (
  alias     TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  source    TEXT NOT NULL CHECK (source IN ('catalog', 'rules', 'name'))
) STRICT;

CREATE INDEX registry_aliases_by_entity ON registry_aliases (entity_id);

-- The running record of each catalog id across hourly observations (6.3): one row per id.
CREATE TABLE registry_observations (
  catalog_id TEXT    PRIMARY KEY,
  present    INTEGER NOT NULL CHECK (present IN (0, 1)),
  since_seq  INTEGER NOT NULL,
  body       TEXT    NOT NULL
) STRICT;

-- Quarantined catalog diffs awaiting release (6.3).
CREATE TABLE registry_holds (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL CHECK (status IN ('open', 'released', 'superseded')),
  opened_hour   TEXT NOT NULL,
  resolved_hour TEXT,
  body          TEXT NOT NULL
) STRICT;

-- Requests and tokens per model per UTC day (8.5).
CREATE TABLE llm_usage (
  model_id        TEXT    NOT NULL,
  date            TEXT    NOT NULL,
  requests        INTEGER NOT NULL CHECK (requests >= 0),
  tokens          INTEGER NOT NULL CHECK (tokens >= 0),
  fallbacks       INTEGER NOT NULL CHECK (fallbacks >= 0),
  last_request_at TEXT,
  PRIMARY KEY (model_id, date)
) STRICT;

-- One row per job run (13.2).
CREATE TABLE runs (
  id         TEXT    PRIMARY KEY,
  started_at TEXT    NOT NULL,
  ended_at   TEXT    NOT NULL,
  exit_code  INTEGER NOT NULL CHECK (exit_code IN (0, 1, 2)),
  body       TEXT    NOT NULL
) STRICT;

CREATE INDEX runs_by_start ON runs (started_at);

-- Small flags: founding hour, founding seed, paused, retired models.
CREATE TABLE kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

-- The viewer's data (9.4), one table per endpoint. The viewer API reads these and nothing else (R9).
CREATE TABLE published_manifest (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE published_hours (
  hour_id    TEXT    PRIMARY KEY,
  rev        INTEGER NOT NULL CHECK (rev >= 1),
  body       TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
) STRICT;

CREATE TABLE published_states (
  hour_id    TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE published_days (
  date       TEXT    PRIMARY KEY,
  closed     INTEGER NOT NULL CHECK (closed IN (0, 1)),
  body       TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
) STRICT;

CREATE TABLE published_citizens (
  id         TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE published_recap (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE published_health (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
