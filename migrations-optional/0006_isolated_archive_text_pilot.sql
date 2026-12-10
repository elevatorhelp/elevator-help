-- Standalone schema for a dedicated EMPTY pilot D1 only. Do not use the
-- normal migration runner or an archive with an existing archive_chunks.
CREATE TABLE archive_text_pilot_snapshot (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  snapshot TEXT NOT NULL,
  sealed INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1))
);
CREATE TABLE archive_text_pilot_usage (
  usage_day TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 5)
);
CREATE TABLE archive_chunks (
  slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 128),
  id TEXT NOT NULL UNIQUE,
  text TEXT NOT NULL CHECK(length(CAST(text AS BLOB)) BETWEEN 1 AND 4096),
  source_file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  source_path TEXT NOT NULL,
  page INTEGER NOT NULL CHECK(page > 0),
  chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
  content_type TEXT NOT NULL CHECK(content_type = 'standard'),
  public_reference TEXT CHECK(public_reference IS NULL OR length(public_reference) BETWEEN 4 AND 120)
);
-- Create only on the dedicated database: the ZIP/export or ongoing ingestion
-- does not populate this fixed snapshot. Load eligible records explicitly,
-- install optional 0005 to build its index, then seal the manifest.
CREATE TRIGGER pilot_sealed_insert BEFORE INSERT ON archive_chunks
WHEN EXISTS(SELECT 1 FROM archive_text_pilot_snapshot WHERE sealed = 1)
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
CREATE TRIGGER pilot_sealed_update BEFORE UPDATE ON archive_chunks
WHEN EXISTS(SELECT 1 FROM archive_text_pilot_snapshot WHERE sealed = 1)
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
CREATE TRIGGER pilot_sealed_delete BEFORE DELETE ON archive_chunks
WHEN EXISTS(SELECT 1 FROM archive_text_pilot_snapshot WHERE sealed = 1)
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
CREATE TRIGGER pilot_sealed_manifest_update BEFORE UPDATE ON archive_text_pilot_snapshot
WHEN old.sealed = 1
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
CREATE TRIGGER pilot_sealed_manifest_delete BEFORE DELETE ON archive_text_pilot_snapshot
WHEN old.sealed = 1
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
CREATE TRIGGER pilot_sealed_manifest_insert BEFORE INSERT ON archive_text_pilot_snapshot
WHEN EXISTS(SELECT 1 FROM archive_text_pilot_snapshot WHERE sealed = 1)
BEGIN SELECT RAISE(ABORT,'pilot sealed'); END;
