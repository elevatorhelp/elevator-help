import assert from "node:assert/strict";
import { summarizeArchiveInventory, ARCHIVE_INDEX_VERSION, RAW_EMBEDDING_VERSION, DOCUMENT_MAP_VERSION } from "./drive-ingest.mjs";

const file = id => ({ id, name: id + ".pdf", sourcePath: id + ".pdf", md5Checksum: "v1" });
const current = {
  evidenceFingerprint: "v1", archiveIndexVersion: ARCHIVE_INDEX_VERSION, evidenceIds: ["e"],
  rawFingerprint: "v1", rawEmbeddingVersion: RAW_EMBEDDING_VERSION, ids: ["r"],
  mapFingerprint: "v1", mapVersion: DOCUMENT_MAP_VERSION, mapIds: ["m"],
};
function check(files, records, evidence, raw, map, workRequired) {
  const s = summarizeArchiveInventory(files, records);
  assert.deepEqual(s.ready, { evidence, raw, map });
  assert.equal(s.evidence, evidence);
  assert.ok(raw <= s.raw && map <= s.map);
  assert.equal(evidence + raw + map, s.pending);
  assert.equal(s.workRequired, workRequired);
  return s;
}
const a = file("a");
check([], {}, 0, 0, 0, false);
check([a], { a: current }, 0, 0, 0, false);
assert.equal(check([], { a: current }, 0, 0, 0, true).missing, 1);
check([a], { a: { ...current, missingScanCount: 1 } }, 0, 0, 0, true);
check([a], { a: { ...current, name: "previous.pdf" } }, 1, 0, 0, true);
const overlap = check([a, file("b"), file("c")], {
  b: { ...current, metadataRefreshPendingRaw: true, metadataRefreshPendingMap: true },
  c: { ...current, metadataRefreshPendingMap: true },
}, 1, 1, 1, true);
assert.equal(overlap.raw, 2);
assert.equal(overlap.map, 3);
console.log("PASS: six archive readiness cases");
