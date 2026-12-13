-- Reads that stay cheap as the log grows (D-069, docs/DATABASE_AUDIT_REPORT.md).
-- Turso's free plan allows 500 million rows read a month, and every row a query scans is counted.
-- Before this migration the hourly run scanned the whole events, ticks and runs tables, so its reads
-- grew with the age of the village and would pass the allowance in its fifth month.
-- No table is added (the tables stay those of MODELORA.md 9.3). One index is replaced by a wider one.

-- The latest completed tick: one row read from the end of this index, not a scan and a sort.
CREATE INDEX ticks_by_completed ON ticks (hour_id) WHERE status = 'completed';

-- The ticks started in a month, for the rows-written count: a range of this index.
CREATE INDEX ticks_by_start ON ticks (started_at);

-- The newest runs, ordered by start and then id: read from the end of this index. It replaces
-- runs_by_start, which could not give the second key, so the whole table was sorted.
DROP INDEX runs_by_start;
CREATE INDEX runs_by_start_id ON runs (started_at, id);

-- The number of events per month of their `at`, kept in kv under 'log.rows.YYYY-MM' by the database
-- itself: the trigger below adds one in the same statement as every insert, so the count is exact,
-- and a rolled-back or skipped insert counts nothing. Counting the log is then a few kv rows, not a
-- scan of every event. (The key names no table, so the prefixed copies of the contract suites keep it.)
INSERT INTO kv (key, value, updated_at)
SELECT 'log.rows.' || substr(at, 1, 7), CAST(COUNT(*) AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM events GROUP BY substr(at, 1, 7);

CREATE TRIGGER events_count_insert
AFTER INSERT ON events
BEGIN
  INSERT INTO kv (key, value, updated_at)
    VALUES ('log.rows.' || substr(NEW.at, 1, 7), '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at;
END;
