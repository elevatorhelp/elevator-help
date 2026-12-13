import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportRegularTables, fingerprints } from "./export-regular-tables.mjs";
import { DatabaseSync } from "node:sqlite";
import { answerStandardsQuestion } from "../app/lib/cortex-standards-engine.ts";
import { searchArchiveText } from "../app/lib/archive-text-search.ts";

const db = new DatabaseSync(":memory:");
const sql = (name) => readFileSync(new URL(
  (name === "0005_archive_text_search.sql" ? "../migrations-optional/" : "../migrations/") + name,
  import.meta.url,
), "utf8");
db.exec(sql("0002_archive_evidence.sql"));
const insert = db.prepare(`INSERT INTO archive_chunks
  (id,text,source_file_id,file_name,source_path,page,chunk_index,content_type,updated_at)
  VALUES (?,?,?,?,?,4,1,?,1)`);
const fixtures = [
  ["de", "Was ist der Maximalabstand zwischen Fahrkorb und Schachtwand laut Norm?", "Fahrkorb Schachtwand Maximalabstand", "QB 401-1", "4.2.1"],
  ["en", "What clearance is required for the laboratory shield?", "laboratory shield clearance", "QB 401-2", "4.2.2"],
  ["fa", "فاصله مجاز کابین تا دیواره چاه چقدر است؟", "فاصله مجاز کابین دیواره چاه", "QB 401-3", "4.2.3"],
  ["es", "¿Qué separación se exige entre pasarela y carretilla?", "separación pasarela carretilla", "QB 401-4", "4.2.4"],
  ["ar", "ما المسافة اللازمة بين العربة والجدار؟", "المسافة اللازمة العربة والجدار", "QB 401-5", "4.2.5"],
];
const contents = (clause, source) => clause + " " + source + " synthetic fixture only";
for (const [lang, , source, standard, clause] of fixtures) {
  insert.run(lang, contents(clause, source), lang, standard + ".pdf", "/test", "standard");
}
insert.run("irrelevant", "laboratory shield clearance", "irrelevant", "QB 401-6.pdf", "/test", "general");
db.exec(sql("0005_archive_text_search.sql"));
const d1 = {
  prepare(query) {
    return { bind: (...args) => ({ all: async () => ({results: db.prepare(query).all(...args)}) }) };
  },
};
const vector = { query: async () => ({ matches: [] }) };
const ai = { run: async (_name, {text}) => ({ data: text.map(() => [1, 0]) }) };
for (const [lang, question, source, standard, clause] of fixtures) {
  let verificationCalls = 0;
  const mockFetch = async (url, init) => {
    verificationCalls++;
    assert.match(String(url), /:generateContent\?/u);
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    assert.ok(prompt.includes(contents(clause, source)));
    assert.ok(!prompt.includes("QB 401-6"));
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({claims:[{
      standard, clause, text: source, evidenceIndex: 1, evidenceQuote: source + " synthetic fixture only"
    }]})}]}}]});
  };
  const lookup = (enabled) => answerStandardsQuestion(question, {
    questionLanguage: lang, archiveTextSearch: enabled ? (q,c) => searchArchiveText(d1,q,c) : undefined
  }, "offline", ai, vector, undefined, mockFetch, mockFetch, d1);
  assert.equal((await lookup(false)).sufficient, false, "baseline semantic miss");
  assert.equal(verificationCalls, 0);
  const output = await lookup(true);
  assert.equal(output.sufficient, true, lang);
  assert.equal(output.verifiedClaims[0].clause, clause);
  assert.equal(output.verifiedClaims[0].evidenceId, lang);
  assert.equal(verificationCalls, 1, "one verification, not two");
}
insert.run("fresh", "thermal vessel calibration", "fresh", "QB 401-7.pdf", "/test", "standard");
assert.equal((await searchArchiveText(d1, "thermal vessel", [])).at(0)?.id, "fresh");
db.prepare("UPDATE archive_chunks SET text=? WHERE id=?").run("pressure sensor tolerance", "fresh");
assert.equal((await searchArchiveText(d1, "thermal vessel", [])).length, 0);
assert.equal((await searchArchiveText(d1, "pressure sensor", [])).at(0)?.id, "fresh");
db.prepare("DELETE FROM archive_chunks WHERE id=?").run("fresh");
assert.equal((await searchArchiveText(d1, "pressure sensor", [])).length, 0);
const strict = {
  __immutableReadGate: true,
  prepare(query) {
    if (query.includes("ingestion_v2_publications")) {
      return {bind: (id) => ({first: async () => id === "en" ? {active_generation: 88} : null})};
    }
    return d1.prepare(query);
  },
};
assert.equal((await searchArchiveText(strict, "laboratory shield", [])).length, 0);
console.log("PASS: real SQLite text index; 5 languages; cross-domain; verified evidence; no extra provider calls; update, deletion and publication fence.");

const archive = mkdtempSync(join(tmpdir(), "archive-text-restore-"));
try {
  const snapshot = join(archive, "archive.sql");
  exportRegularTables(db, snapshot);
  const restored = new DatabaseSync(":memory:");
  const dump = readFileSync(snapshot, "utf8");
  assert.doesNotMatch(dump, /archive_chunk_text_fts/u);
  restored.exec(dump);
  assert.deepEqual(fingerprints(restored), fingerprints(db));
  // Restore without derived indexes can safely accept new archive writes.
  restored.prepare("UPDATE archive_chunks SET text = text || ? WHERE id = ?").run(" rebuilt marker", "de");
  restored.exec(sql("0005_archive_text_search.sql"));
  assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM archive_chunk_text_fts WHERE archive_chunk_text_fts MATCH 'rebuilt'").get().n, 1);
  console.log("PASS: regular backup restores writable canonical tables and rebuilds the derived index");
} finally {
  rmSync(archive, { recursive: true, force: true });
}

const mismatched = new DatabaseSync(":memory:");
mismatched.exec(sql("0002_archive_evidence.sql"));
mismatched.prepare(`INSERT INTO archive_chunks
  (id,text,source_file_id,file_name,source_path,page,chunk_index,content_type,updated_at)
  VALUES ('x',?, 'x','QB 400-1.pdf','/test',4,1,'standard',1)`).run(
    "4.2.1 The synthetic clearance is 18 mm. 4.2.2 The unrelated test temperature is 99 C."
  );
mismatched.exec(sql("0005_archive_text_search.sql"));
const mismatchedD1 = {prepare: (query) => ({bind: (...args) => ({
  all: async () => ({results: mismatched.prepare(query).all(...args)})
})})};
const misquote = async () => Response.json({candidates:[{content:{parts:[{text:JSON.stringify({claims:[{
  standard:"QB 400-1", clause:"4.2.1", text:"The clearance is 99 mm.", evidenceIndex:1,
  evidenceQuote:"The synthetic clearance is 18 mm."
}]})}]}}]});
const wrong = await answerStandardsQuestion("What is the synthetic clearance?", {
  questionLanguage:"en", archiveTextSearch:(q,c) => searchArchiveText(mismatchedD1,q,c)
}, "offline", ai, vector, undefined, misquote, misquote, mismatchedD1);
assert.equal(wrong.sufficient, false, "a number elsewhere in the chunk must not validate");
console.log("PASS: rejects an unsupported number borrowed from a neighbouring clause");

db.exec("BEGIN");
for (let i=0; i<2001; i++) {
  insert.run("broad-" + i, "generic common clearance", "bulk", "QB 401-8.pdf", "/test", "standard");
}
db.exec("COMMIT");
assert.equal((await searchArchiveText(d1, "generic common", [])).length, 0);
const focused = await searchArchiveText(d1, "generic common laboratory shield", []);
assert.equal(focused.at(0)?.id, "en", "rare concepts preserve retrieval while common postings are skipped");
console.log("PASS: common phrases do not exceed the postings budget");

insert.run("roof", "Kabine Dachgeländer senkrecht prüfen", "roof", "QB 401-9.pdf", "/test", "standard");
insert.run("clearance", "Kabine Schachtwand Abstand waagerecht prüfen", "clearance", "QB 401-10.pdf", "/test", "standard");
assert.deepEqual((await searchArchiveText(d1, "Was steht im Archiv zum Dachgeländer an der Kabine?", [])).map(row => row.id), ["roof"]);
assert.deepEqual((await searchArchiveText(d1, "Was ist Max Kabinen Abstand bis Schacht Wand gemäß aktuelle Norm!?", [])).map(row => row.id), ["clearance"]);
assert.deepEqual(await searchArchiveText(d1, "Kabine Ölfilter", []), []);
console.log("PASS: ignores one-term near-neighbours and recognizes a split compound without double-counting");

const recordedUsage = [];
const savedInfo = console.info;
try {
  console.info = (...parts) => recordedUsage.push(parts);
  let cost = 0;
  const metered = { prepare(query) {
    return { bind(...args) { return { async all() {
      const result = await d1.prepare(query).bind(...args).all();
      return { ...result, meta: {rows_read: ++cost * 7, rows_written: 0} };
    } }; } };
  } };
  assert.equal((await searchArchiveText(metered, "laboratory shield clearance", [])).at(0)?.id, "en");
  assert.deepEqual(recordedUsage, [
    ["Text lookup database usage", {stage:"vocabulary",rowsRead:7,rowsWritten:0}],
    ["Text lookup database usage", {stage:"rank",rowsRead:14,rowsWritten:0}],
  ]);
  assert.doesNotMatch(JSON.stringify(recordedUsage), /laboratory|shield|fixture|clearance/u);
} finally {
  console.info = savedInfo;
}
console.log("PASS: text lookup emits only measured aggregate D1 counters");
