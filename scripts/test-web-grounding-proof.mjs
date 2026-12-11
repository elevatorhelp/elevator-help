import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { hasAttributedWebSpan, unconfirmedWebAnswer } from "../app/lib/web-grounding-proof.ts";
import { historyEvidenceLabel } from "../app/lib/fault-context.ts";

const parts = ["آغاز: A public registry supports this statement."];
const span = "A public registry supports this statement.";
const start = new TextEncoder().encode("آغاز: ").length;
const proof = {
  webSearchQueries: ["public registry"],
  groundingChunks: [{ web: { uri: "https://example.com/registry" } }],
  groundingSupports: [{
    segment: { partIndex: 0, text: span, startIndex: start, endIndex: start + span.length },
    groundingChunkIndices: [0],
  }],
};
assert.equal(hasAttributedWebSpan(parts, proof), true);
assert.equal(hasAttributedWebSpan(parts, { ...proof, webSearchQueries: ["", " "] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingSupports: [] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingChunks: [] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingSupports: [{ ...proof.groundingSupports[0], groundingChunkIndices: [1] }] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingChunks: [{web:{uri:"https://service.internal/article"}}] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingChunks: [{web:{uri:"https://www.example.com:3100/article"}}] }), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingChunks: [{web:{uri:"javascript:alert(1)"}}] }), false);
assert.equal(hasAttributedWebSpan(["Another answer."], proof), false);
assert.equal(hasAttributedWebSpan(parts, { ...proof, groundingSupports: [{
  ...proof.groundingSupports[0], segment:{ text:span }
}] }), true);
assert.equal(historyEvidenceLabel("gemini_web_unverified"), "no web source could be verified for this answer");
assert.match(historyEvidenceLabel("standards_web_fallback"), /did not verify/u);
assert.match(unconfirmedWebAnswer("de-DE"), /konnte/u);
assert.match(unconfirmedWebAnswer("ar"), /الويب/u);
console.log("PASS: missing/forged metadata cannot produce a Web label; valid source span passes Unicode offsets");

const askRoute = readFileSync(new URL("../app/api/ask/route.ts", import.meta.url), "utf8");
assert.doesNotMatch(askRoute, /proxyProductionAnswer|https:\/\/elevator\.help\/api\/ask/u);
assert.doesNotMatch(askRoute, /recordWebResearchCandidate|rememberWebResearch/u);
console.log("PASS: standalone preview does not forward to Production or learn from grounded web replies.");
