import assert from "node:assert/strict";
import { shouldUsePublicWebFallback } from "../app/lib/cortex-evidence-policy.ts";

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
