import assert from "node:assert/strict";
import { answerStandardsQuestion } from "../app/lib/cortex-standards-engine.ts";

// Synthetic fixtures cover a normative clause prefix collision, not a
// particular standard. Exercise real verification through the public engine.
for (const [standard, claimed, actual, accepted] of [
  ["ZX 410-22", "4.2", "4.20", false],
  ["QRS SPEC 900-7", "5.3", "5.3.1", false],
  ["ISO 25745-2:2015", "A.2", "A.20", false],
  // A correct clause does not establish edition ownership from vector metadata.
  ["UV 123-9:2026", "7.1", "7.1", false],
  ["UV 123-9", "7.1", "7.1", true],
  ["ISO 25745-2", "A.2", "A.20", false],
] as const) {
  const quote = "Synthetic requirement for testing source identity only.";
  const result = await answerStandardsQuestion(
    `What does ${standard} clause ${claimed} say?`,
    { questionLanguage: "en" },
    "synthetic-unused-model-key",
    { run: async (_model: string, input: { text: string[] }) =>
      ({ data: input.text.map(() => [1, 0]) }) },
    { query: async () => ({ matches: [{ id: "synthetic", score: 1, metadata: {
      text: `${actual} ${quote}`, standardCode: standard, page: 17,
    } }] }) },
    undefined,
    async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
      text: JSON.stringify({ claims: [{
        standard, clause: claimed, text: quote, evidenceIndex: 1,
        evidenceQuote: quote,
      }] }),
    }] } }] })),
  );
  assert.equal(result.sufficient, accepted,
    `Claim ${claimed} from source ${actual} should be ${accepted ? "accepted" : "rejected"}`);
  assert.equal(result.verifiedClaims.length, accepted ? 1 : 0);
}
console.log("PASS: exact parsed clause identity, no prefix-only citations");

const first = "The sample limit is 12 mm.";
const other = "The alternate limit is 90 mm.";
const chunk = `4.2 Sample\n${first}\n4.3 Alternate\n${other}`;
const cases: [string, boolean, string, string, string, string?, string?][] = [
  ["neighbor", false, chunk, other, other],
  ["spanning", false, chunk, first + " 4.3 Alternate " + other, other],
  ["borrowed", false, chunk, first, other],
  ["same section outside quote", false, "4.2 Sample\n" + first + " " + other, first, other],
  ["ambiguous duplicate", false, chunk.replace(other, first), first, first],
  ["duplicate heading", false, chunk.replace("4.3", "4.2"), first, first],
  ["annex", true, "A.2 Sample\n" + first, first, first, "A.2"],
  ["unstructured", true, "See clause 4.2 for samples: " + first, first, first],
  ["wrapped", true, chunk.replace("limit is", "limit\nis"), first, first],
  ["heading only quantity", false, chunk, first, "The limit is 4.2 mm."],
];
for (const value of ["۹۰", "٩٠", "1۲", "१२", "-12", "12e2", "12,000"]) {
  cases.push(["unsupported or changed " + value, false, chunk, first, "Limit " + value + " mm."]);
}
for (const [language, sentence] of [
  ["en", first], ["de", "Der Grenzwert ist 12 mm."], ["es", "El límite es 12 mm."],
  ["fa", "حد نمونه ۱۲ میلی‌متر است."], ["ar", "الحد هو ١٢ ملم."],
]) {
  cases.push([language, true, chunk, first, sentence, "4.2", language]);
  cases.push([language + " neighbor", false, chunk, other, sentence.replace(/12|۱۲|١٢/u, "90"), "4.2", language]);
}
const mismatches: string[] = [];
for (const [name, expected, source, quote, text, clause = "4.2", questionLanguage = "en"] of cases) {
  const standard = "ZX 410-22";
  let embeddings = 0, queries = 0, replies = 0;
  const result = await answerStandardsQuestion(
    `What does ${standard} clause ${clause} say?`, { questionLanguage }, "synthetic",
    { run: async (_model: string, input: { text: string[] }) => {
      embeddings++;
      return { data: input.text.map(() => [1, 0]) };
    } },
    { query: async () => {
      queries++;
      return { matches: [{ id: "sample", score: 1, metadata: { standardCode: standard, text: source } }] };
    } },
    undefined,
    async () => {
      replies++;
      const claims = [{ standard, clause, text, evidenceIndex: 1, evidenceQuote: quote }];
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ claims }) }] } }] });
    },
  );
  assert.deepEqual([embeddings, queries, replies], [1, 4, 1], name);
  if (result.sufficient !== expected || result.verifiedClaims.length !== Number(expected) ||
      (expected && !result.answer.includes(text))) mismatches.push(name);
}
assert.deepEqual(mismatches, []);
console.log("PASS: non-reviewed quote boundaries and quantities", cases.length);

// Discovery matches cannot establish which edition owns a section.
const wanted = "ZX 410-22:2026", older = "ZX 410-22:2020", bare = "ZX 410-22";
const ask = (code: string) => `What does ${code} clause 4.2 say?`;
const editionFailures: string[] = [];
for (const [name, original, effective, owner, claim, index] of [
  ["incidental", wanted, wanted, older, wanted, false],
  ["wrong claim", wanted, wanted, older, older, false],
  ["index incidental", wanted, wanted, older, wanted, true],
  ["index wrong claim", wanted, wanted, older, older, true],
  ["metadata alone", wanted, wanted, wanted, wanted, false],
  ["index alone", wanted, wanted, wanted, wanted, true],
  ["dropped", wanted, bare, bare, bare, false],
  ["conflict", wanted, older, older, older, false],
  ["normalized only", bare, wanted, wanted, wanted, false],
  ["unspecified", bare, bare, bare, bare, false],
  ["index unspecified", bare, bare, bare, bare, true],
] as const) {
  const source = (owner === older ? `See ${wanted} for revisions.\n` : "") + "4.2 Sample\n" + first;
  let reads = 0, batches = 0, queries = 0, replies = 0;
  const db = { prepare: () => ({ bind: () => ({ all: async () => {
    reads++;
    return { results: [{ id: "sample", identifier_labels: effective,
      file_name: owner, text: source, page: 1 }] };
  } }) }) };
  const result = await answerStandardsQuestion(
    ask(effective), { relevanceQuestion: ask(original), questionLanguage: "en" }, "synthetic",
    { run: async (_model: string, input: { text: string[] }) => {
      batches++;
      return { data: input.text.map(() => [1, 0]) };
    } },
    { query: async () => {
      queries++;
      return { matches: [{ id: "sample", score: 1, metadata: { standardCode: owner, text: source } }] };
    } },
    undefined, async () => {
      replies++;
      const claims = [{ standard: claim, clause: "4.2", text: first, evidenceQuote: first, evidenceIndex: 1 }];
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ claims }) }] } }] });
    }, undefined, index ? db : undefined,
  );
  const eligible = original === bare && effective === bare;
  const counts = [reads, batches, queries, replies];
  if (result.sufficient !== eligible || result.verifiedClaims.length !== Number(eligible) ||
      counts.join() !== (eligible ? (index ? "1,0,0,1" : "0,1,4,1") : "0,0,0,0")) {
    editionFailures.push(`${name} sufficient=${result.sufficient} counts=${counts}`);
  }
}
assert.deepEqual(editionFailures, []);
console.log("PASS: explicit edition authority and unspecified controls");

await import("./test-reviewed-citation-numbers.ts");
