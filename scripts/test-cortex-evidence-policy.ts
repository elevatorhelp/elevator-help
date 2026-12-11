import assert from "node:assert/strict";
import { explicitlyRequestsPublicWeb, shouldPreferVerifiedPlanningEvidence, shouldUsePublicWebFallback } from "../app/lib/cortex-evidence-policy.ts";

const base = {
  evidenceNeed: "direct",
  explicitWebRequest: false,
  internalEvidenceMissing: false,
  requiredVerificationMissing: false,
};

assert.equal(shouldUsePublicWebFallback(base), false);
assert.equal(
  shouldUsePublicWebFallback({ ...base, evidenceNeed: "web_current" }),
  true,
);
assert.equal(
  shouldUsePublicWebFallback({ ...base, internalEvidenceMissing: true }),
  true,
  "An archive miss with no verified standards evidence must fall back to public web research",
);
assert.equal(
  shouldUsePublicWebFallback({ ...base, requiredVerificationMissing: true }),
  true,
  "Missing required evidence must fall back to public web research",
);

const verifiedStandardsAfterGeneralMiss = {
  ...base,
  internalEvidenceMissing: true,
  hasVerifiedStandardClaims: true,
};

assert.equal(
  shouldUsePublicWebFallback(verifiedStandardsAfterGeneralMiss),
  false,
  "A general archive miss must not discard verified standards claims",
);
assert.equal(
  shouldUsePublicWebFallback({
    ...verifiedStandardsAfterGeneralMiss,
    explicitWebRequest: true,
  }),
  true,
  "An explicit web request remains eligible for public web",
);
assert.equal(
  shouldUsePublicWebFallback({
    ...verifiedStandardsAfterGeneralMiss,
    evidenceNeed: "web_current",
  }),
  true,
  "Requests needing current evidence remain eligible for public web",
);
assert.equal(
  shouldUsePublicWebFallback({
    ...verifiedStandardsAfterGeneralMiss,
    requiredVerificationMissing: true,
  }),
  true,
  "An unmet required verification still allows public web fallback",
);

console.log("PASS: Cortex web fallback preserves verified standards evidence");

const ordinaryPlanning = {
  intent: "planning",
  hasVerifiedStandardClaims: true,
  explicitWebRequest: false,
  hasEquipmentSpecificNeed: false,
};
assert.equal(shouldPreferVerifiedPlanningEvidence(ordinaryPlanning), true);
for (const override of [
  { intent: "troubleshooting" },
  { hasVerifiedStandardClaims: false },
  { explicitWebRequest: true },
  { evidenceNeed: "web_current" },
  { hasEquipmentSpecificNeed: true },
]) {
  assert.equal(shouldPreferVerifiedPlanningEvidence({ ...ordinaryPlanning, ...override }), false);
}
console.log("PASS: verified, ordinary planning skips redundant lookup; explicit web, equipment-specific and evidence misses retain prior routing");


for (const query of ["KONE Fehlermeldung im Handbuch", "What does this product manual say?", "دفترچهٔ مدل رو بگو"]) {
  assert.equal(explicitlyRequestsPublicWeb(query), false, query);
}
for (const query of ["Search the web for documentation", "Such online nach dem Datenblatt", "آخرین اطلاعات رو از وب پیدا کن", "consulta en internet", "ابحث في الويب"]) {
  assert.equal(explicitlyRequestsPublicWeb(query), true, query);
}
console.log("PASS: asking for a manual isn't asking for web search");
