import assert from "node:assert/strict";
import {
  competingSectionFitsQuestionBetter as veto,
  numberedEvidenceSections,
  quoteFitsNumberedSection as fits,
} from "../app/lib/standards-quote-relevance.ts";

// Wholly synthetic clauses; same data in differing orders must not move the
// decision. Each wrong passage shares two query concepts but lacks the
// discriminating component. No source-specific rules are in the guard.
for (const [lang, question, right, wrong] of [
  ["de", "Welcher Abstand am Lüftungsgitter zur Schutzwand gilt?",
    "Der Abstand vom Lüftungsgitter zur Schutzwand wird gemessen.",
    "Der Abstand zur Schutzwand betrifft den Bodensensor."],
  ["en", "What clearance is required between the exhaust grille and the barrier?",
    "Clearance between the exhaust grille and the barrier is measured at the edges.",
    "Clearance at the barrier protects the floor monitor."],
  ["es", "¿Qué separación se exige entre la rejilla y la barrera?",
    "La separación entre la rejilla y la barrera se mide en horizontal.",
    "La separación con la barrera protege el sensor del suelo."],
  ["fa", "فاصله دریچه تا مانع چقدر است؟",
    "فاصله دریچه تا مانع از لبه محاسبه می‌شود.",
    "فاصله مانع برای حسگر کف اندازه‌گیری می‌شود."],
  ["ar", "ما المسافة بين شبكة التهوية والحاجز؟",
    "المسافة بين شبكة التهوية والحاجز تقاس أفقيا.",
    "المسافة مع الحاجز تخص حساس الأرضية."],
]) {
  const sources = [`4.1.1 ${right}`, `4.1.2 ${wrong}`];
  assert.equal(veto(question, "4.1.2", wrong, sources.toReversed()), true, lang + " wrong");
  assert.equal(veto(question, "4.1.1", right, sources), false, lang + " right");
  assert.equal(fits(sources.join("\n"), "4.1.1", wrong), false, lang + " cross-clause");
  assert.equal(fits(sources.join("\n"), "4.1.1", right), true, lang + " correct section");
}

const cross = [
  "4.1.2 Clearances at the lab barrier are checked at the floor sensor.",
  "4.1.1 Der Abstand zwischen Lüftungsgitter und Schutzwand wird an ihren Außenkanten gemessen.",
];
assert.equal(veto("What clearance is required between the ventilation grille and the lab barrier?",
  "4.1.1", cross[1].slice(6), cross), false, "cross-language source is not rejected by a lexical non-match");
assert.equal(veto("What is the lab barrier clearance?", "4.1.2", cross[0].slice(6), cross), false,
  "no lexical veto when no comparable explicit distinction exists");

const wrapped = "D.7 Prüflast und Bezugspunkt\n2.5 kN gelten im Versuchsaufbau. 4.2.3. Ein eigenständiger Abschnitt.";
assert.deepEqual(numberedEvidenceSections(wrapped).map((s) => s.clause), ["D.7", "4.2.3"]);
assert.equal(fits(wrapped, "D.7", "2.5 kN gelten im Versuchsaufbau."), true);
assert.equal(fits(wrapped, "D.7", "Ein eigenständiger Abschnitt."), false);
assert.equal(fits(wrapped, "4.2.3", "Ein eigenständiger Abschnitt."), true);
assert.equal(fits("A scanned passage mentions D.7 mid-sentence with no reliable heading.",
  "D.7", "with no reliable heading."), true, "unstructured excerpt preserves baseline fallback");
console.log("PASS: lexical competing-clause veto in five languages, positive/cross-language controls, same-chunk quote boundary and wrapped unit line");
