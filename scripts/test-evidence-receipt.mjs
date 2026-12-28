import assert from "node:assert/strict";
import {
  ARCHIVE_INDEX_VERSION, canResumeEvidence, processEvidenceIndex, verifyEvidenceReceipt,
} from "./drive-ingest.mjs";

const file = { id: "fixture", name: "fixture.txt", mimeType: "text/plain", md5Checksum: "v1" };
const receipt = ids => ({ ok: true, archiveIndexVersion: ARCHIVE_INDEX_VERSION, indexed: ids.length, ids });
const batch = [{ id: "a" }, { id: "b" }];
verifyEvidenceReceipt(receipt(["a", "b"]), batch);
assert.throws(() => verifyEvidenceReceipt(receipt(["a", "a"]), [batch[0], batch[0]]), /RECEIPT_MISMATCH/);

const originalFetch = globalThis.fetch;
let reply, writes = [], saved;
globalThis.fetch = async (url, options) => {
  if (url === "https://www.googleapis.com/drive/v3/files/fixture?alt=media")
    return new Response("Synthetic archive paragraph. ".repeat(900));
  assert.equal(options.method, "POST");
  const { action, chunks } = JSON.parse(options.body);
  assert.equal(action, "index_evidence");
  const ids = chunks.map(c => c.id);
  writes.push(ids);
  return Response.json(reply(receipt(ids)));
};
const run = (fingerprint, onProgress) => {
  const resume = canResumeEvidence(saved, fingerprint);
  return processEvidenceIndex({ ...file, md5Checksum: fingerprint }, "fake", "fake", {
    startChunk: resume ? saved.evidenceNextChunk : 0,
    initialIds: resume ? saved.partialEvidenceIds : [],
    onProgress,
  });
};
try {
  for (const change of [
    () => null, r => ({ ...r, ok: undefined }), r => ({ ...r, ok: 1 }),
    r => ({ ...r, archiveIndexVersion: "wrong" }), r => ({ ...r, indexed: String(r.indexed) }),
    r => ({ ...r, indexed: r.indexed - 1 }), r => ({ ...r, ids: undefined }),
    r => ({ ...r, ids: r.ids.slice(1) }), r => ({ ...r, ids: [...r.ids, "extra"] }),
    r => ({ ...r, ids: r.ids.map(() => r.ids[0]) }), r => ({ ...r, ids: r.ids.slice().reverse() }),
    r => ({ ...r, ids: ["unexpected", ...r.ids.slice(1)] }),
  ]) {
    reply = change;
    await assert.rejects(run("v1", () => assert.fail("advanced on bad receipt")),
      /ARCHIVE_EVIDENCE_(VERSION|RECEIPT)_MISMATCH/);
  }
  writes = [];
  reply = r => r;
  await assert.rejects(run("v1", ({ ids, nextChunk }) => {
    if (saved) throw Error("interrupt before second save");
    saved = { partialArchiveIndexVersion: ARCHIVE_INDEX_VERSION,
      partialEvidenceFingerprint: "v1", partialEvidenceIds: ids, evidenceNextChunk: nextChunk };
  }), /interrupt before second save/);
  assert.equal(writes.length, 2);
  assert.deepEqual(saved.partialEvidenceIds, writes[0]);
  assert.equal(canResumeEvidence(saved, "v1"), true);
  const completed = await run("v1");
  assert.deepEqual(writes[2], writes[1]);
  assert.deepEqual(completed, [...writes[0], ...writes.slice(2).flat()]);
  assert.equal(new Set(completed).size, completed.length);
  assert.equal(canResumeEvidence(saved, "v2"), false);
  const restart = writes.length;
  await run("v2");
  assert.deepEqual(writes[restart], writes[0]);
  console.log("PASS: receipt validation, interrupted replay and changed fingerprint restart");
} finally {
  globalThis.fetch = originalFetch;
}
