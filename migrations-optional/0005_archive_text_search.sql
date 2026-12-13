-- Rebuildable derived index, not a source of truth. No duplicate excerpt
-- storage: the canonical text remains in archive_chunks.
CREATE VIRTUAL TABLE IF NOT EXISTS archive_chunk_text_fts
USING fts5(text, content='archive_chunks', content_rowid='rowid', tokenize='unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS archive_chunk_text_vocab
USING fts5vocab(archive_chunk_text_fts, 'row');

CREATE TRIGGER IF NOT EXISTS archive_chunk_text_insert AFTER INSERT ON archive_chunks BEGIN
  INSERT INTO archive_chunk_text_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER IF NOT EXISTS archive_chunk_text_delete AFTER DELETE ON archive_chunks BEGIN
  INSERT INTO archive_chunk_text_fts(archive_chunk_text_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER IF NOT EXISTS archive_chunk_text_update AFTER UPDATE OF text ON archive_chunks
WHEN old.text IS NOT new.text BEGIN
  INSERT INTO archive_chunk_text_fts(archive_chunk_text_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
  INSERT INTO archive_chunk_text_fts(rowid, text) VALUES (new.rowid, new.text);
END;

-- Index existing rows. Measure index size and ingest cost in an isolated
-- copy before approving this migration against Production.
INSERT INTO archive_chunk_text_fts(archive_chunk_text_fts) VALUES ('rebuild');
