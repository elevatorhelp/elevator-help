import assert from 'node:assert/strict';
import {standardFreshnessLanguage, assertsUnverifiedEditionFreshness} from '../app/lib/standard-edition-policy.ts';
import {answerStandardsQuestion} from '../app/lib/cortex-standards-engine.ts';
import {requiresStandardSafetyCheck} from '../app/lib/query-policy.ts';
const inputs = {
  de: 'Was ist Max Kabinen Abstand bis Schacht Wand gemäß aktuelle Norm!?',
  en: 'What clearance does the current standard require?',
  es: '¿Qué distancia exige la norma vigente?',
  fa: 'حداکثر فاصله طبق استاندارد فعلی چقدر است؟',
  ar: 'ما المسافة حسب المعيار الساري؟',
};
// Fixed regression snapshot, not an applicability verdict at runtime.
// European Commission: https://single-market-economy.ec.europa.eu/sectors/mechanical-engineering/lifts_en
const publicationStatusFixture = [
  { designation: 'EN 81-20:2020', publicationYear: 2020, citedInGuidance: true },
  { designation: 'EN ISO 8100-1:2026', publicationYear: 2026, citedInGuidance: false },
];
assert.notEqual(
  publicationStatusFixture.find(row => row.citedInGuidance).designation,
  publicationStatusFixture.toSorted((a, b) => b.publicationYear - a.publicationYear)[0].designation,
);
let calls=0;
let retrievalCalls=0;
const noProvider=async()=>{calls++;throw Error('must not fetch');};
const metadataOnlyDb={prepare() {
  retrievalCalls++;
  return {bind() { return this; }, async all() { return {results: publicationStatusFixture}; }};
}};
for (const [language,question] of Object.entries(inputs)) {
  assert.equal(standardFreshnessLanguage(question),language);
  assert.equal(requiresStandardSafetyCheck(question),true);
  const output=await answerStandardsQuestion(question,{questionLanguage:language},'offline',null,null,undefined,noProvider,noProvider,metadataOnlyDb);
  assert.equal(output.sufficient,false);
  assert.equal(output.currentEditionUnverified,true);
  assert.deepEqual(output.verifiedClaims,[]);
  assert.doesNotMatch(output.answer,/\d/);
}
assert.equal(calls,0);
assert.equal(retrievalCalls,0);
assert.equal(standardFreshnessLanguage('What is the current draw of the device according to IEC 60034-1?'),undefined);
assert.equal(standardFreshnessLanguage('Was steht in DIN EN 81-20:2014-11?'),undefined);
assert.ok(assertsUnverifiedEditionFreshness('Nach aktueller Norm gilt der Abschnitt zum Abstand zur Schachtwand.'));
assert.ok(assertsUnverifiedEditionFreshness('The current edition requires a specific measurement.'));
assert.ok(!assertsUnverifiedEditionFreshness('The current flows through the measured circuit.'));
console.log('PASS: no authoritative wording or provider call for unverified current-edition requests across five languages');

const { unconfirmedStandardAnswer } = await import("../app/lib/standard-edition-policy.ts");
const { addWebSourceLabel } = await import("../app/lib/source-label.ts");
for (const language of ["de", "en", "es", "fa", "ar"]) {
  const answer = unconfirmedStandardAnswer(language);
  assert.ok(answer.length > 35);
  assert.doesNotMatch(answer, /\d|archive|archiv|آرشیو/iu);
  const labeled = addWebSourceLabel(answer, language);
  assert.equal(addWebSourceLabel(labeled, language), labeled);
}
assert.match(addWebSourceLabel(unconfirmedStandardAnswer("ar"), "ar"), /المصدر: بحث الويب/u);
