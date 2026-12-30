import assert from "node:assert/strict";
import {parseArchiveRunMetrics} from "../app/lib/admin-archive-run-metrics.ts";
// Register the canonical snapshot tests with node:test in this same process.
import "../test/admin-archive-run-metrics.test.mjs";

const log = [
  "Found 241 supported documents in configured Drive scope",
  "Ingestion phase preference: map; selected: raw",
  "Archive backlog (all pending): evidence=104, raw=162, map=168",
  "Archive eligible queues: evidence=104, raw=76, map=6",
  "76 document(s) need the raw phase",
  "Done. Attempted 2 file(s); 0 failed; 74 not selected this run. Gemini calls reserved: 6/60.",
].join("\n");
const result = parseArchiveRunMetrics(log);
assert.equal(result?.supportedFiles,241);
assert.deepEqual(result?.pending,{evidence:104,raw:162,map:168});
assert.deepEqual(result?.processed,{evidence:137,raw:79,map:73});
assert.equal(result?.pendingOperations,434);
assert.equal(result?.selectedPhase,"raw");
assert.equal(result?.attempted,2);
assert.equal(result?.failed,0);
assert.equal(result?.newFiles,null);
assert.equal(result?.estimatedRemainingDays,null);
assert.equal(parseArchiveRunMetrics("Found 241 supported documents"),null);
assert.equal(parseArchiveRunMetrics(log.replace("evidence=104","evidence=999")),null);
const largerBatch = parseArchiveRunMetrics(log.replace("Attempted 2", "Attempted 9"));
assert.equal(largerBatch?.supportedFiles,241);
assert.equal(largerBatch?.attempted,9);
assert.equal(largerBatch?.failed,0);
assert.equal(largerBatch?.estimatedRemainingDays,null);
assert.equal(parseArchiveRunMetrics(log.replace("Attempted 2", "Attempted 242")),null);
assert.equal(parseArchiveRunMetrics(log.replace("0 failed", "3 failed")),null);
console.log("Legacy archive aggregate parser checks PASS.");
