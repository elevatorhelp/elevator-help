import assert from "node:assert/strict";
import { answerStandardsQuestion } from "../app/lib/cortex-standards-engine.ts";

const standard = "SPEC 99-1";
const question = "What does SPEC 99-1 Spring edition clause 4.2 require?";
const quote = "The maximum sample length is 12.5 mm.";
const neighbor = "The separate minimum is 77 mm.";
const labels = {
  en: "PDF page", de: "PDF-Seite", es: "página del PDF", fa: "صفحهٔ PDF", ar: "صفحة PDF",
};
async function check(value: string, expected: boolean, source = quote, cited = source,
  questionLanguage: keyof typeof labels = "en") {
  const row = {
    logical_id: "fragment", document_id: "synthetic", generation: 1,
    source_fingerprint: "a".repeat(64), reference: standard, edition: "Spring edition",
    clause: "4.2", page: 8, revision_candidate: 0, active: 1,
    text: `4.2 Sample length\n${source}\n4.3 Other length\n${neighbor}`,
  };
  let reads = 0, calls = 0;
  const db = { prepare(sql: string) {
    assert.match(sql, /ingestion_official_citation_reviews/);
    return { bind(keys: unknown, scope: unknown) {
      assert.equal(scope, "synthetic");
      assert.ok(JSON.parse(String(keys)).includes("spec 99 1"));
      return { async all() { reads++; return { results: [row] }; } };
    } };
  } };
  const prefix = {
    en: "Maximum length", de: "Maximale Länge", es: "Longitud máxima",
    fa: "حداکثر طول", ar: "الطول الأقصى",
  }[questionLanguage];
  const text = `${prefix}: ${value} mm.`;
  const claim = { evidenceIndex: 1, standard, clause: "4.2", text, evidenceQuote: cited };
  const result = await answerStandardsQuestion(question, { questionLanguage },
    "synthetic", undefined, undefined, undefined, async () => {
      calls++;
      return Response.json({ candidates: [{ content: { parts: [
        { text: JSON.stringify({ claims: [claim] }) },
      ] } }] });
    }, undefined, undefined, { db, scope: "synthetic" });
  assert.equal(reads, 1);
  assert.equal(calls, 1);
  assert.equal(result.sufficient, expected, `${value}: sufficient=${result.sufficient}`);
  assert.equal(result.verifiedClaims.length, expected ? 1 : 0);
  assert.equal(result.answer.includes(text), expected);
  const citation = `SPEC 99-1, Spring edition, 4.2 (${labels[questionLanguage]} 8)`;
  if (expected) assert.ok(result.answer.includes(`${citation} — ${text}`));
  else {
    assert.ok(!result.answer.includes("SPEC 99-1"));
    assert.ok(!result.answer.includes(value));
  }
}

async function main() {
  await check("۹۹", false);
  for (const value of ["12.5", "12,5", "١٢٫٥", "۱۲٫۵", "۱۲.۵", "4.2 requires 12.5"])
    await check(value, true);
  await check("12.5", true, quote.replace("12.5", "۱۲٫۵"));
  await check("١٢٫٥", true, quote.replace("12.5", "12,5"));
  await check("1234", true, quote.replace("12.5", "1234"));
  for (const value of ["١٢٫٦", "۱۲٫۵ plus ۷۷", "۴٫۲", "٤.٢", "4,2", "77"])
    await check(value, false);
  await check("77", false, quote, neighbor);
  await check("۴٫۲", false, quote, "4.2 Sample length " + quote);
  // Even identical unsupported syntax on both sides must not pass via fragments.
  for (const value of [
    "1۲.5", "١۲٫٥", "1,234", "1.234", "1,234.5", "1.234,5", "۱۲٬۵۰۰",
    "1 234", "1’234", "1_234", "-12.5", "+12.5", "− ۱۲٫۵", "±12.5",
    "12e5", "12E-5", "۱۲e۵", "१२", "１２", "½", ".5", "1/2",
    "12，5", "12،5", "12..5", "12．5", "1 234", "12. 5",
  ]) await check(value, false, quote.replace("12.5", value));
  await check("12.5", false, quote + " Also १२ mm.");
  for (const [locale, supported, changed] of [
    ["fa", "۱۲٫۵", "۱۲٫۶"], ["ar", "١٢٫٥", "١٢٫٦"], ["de", "12,5", "12,6"],
    ["es", "12,5", "12,6"], ["en", "12.5", "12.6"],
  ] as const) {
    await check(supported, true, quote, quote, locale);
    await check(changed, false, quote, quote, locale);
  }
  console.log("PASS: reviewed citation quantities and five localized renderings");
}
await main();
