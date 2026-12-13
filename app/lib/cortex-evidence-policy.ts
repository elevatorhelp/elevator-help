export type EvidenceFallbackState = {
  evidenceNeed?: string | null;
  explicitWebRequest: boolean;
  internalEvidenceMissing: boolean;
  hasVerifiedStandardClaims?: boolean;
  requiredVerificationMissing: boolean;
};

export function shouldUsePublicWebFallback(state: EvidenceFallbackState) {
  return Boolean(
    state.evidenceNeed === "web_current" ||
      state.explicitWebRequest ||
      (state.internalEvidenceMissing && !state.hasVerifiedStandardClaims) ||
      state.requiredVerificationMissing,
  );
}

// Verified normative constraints satisfy the source need for an ordinary
// planning question. A second general retrieval could spend more and replace
// those constraints with merely quoted evidence. Keep combined search for
// genuine equipment-specific requests, and preserve explicit web intent.
export function shouldPreferVerifiedPlanningEvidence(state: {
  intent?: string | null;
  hasVerifiedStandardClaims: boolean;
  explicitWebRequest: boolean;
  evidenceNeed?: string | null;
  hasEquipmentSpecificNeed: boolean;
}) {
  return state.intent === "planning" && state.hasVerifiedStandardClaims &&
    !state.explicitWebRequest && state.evidenceNeed !== "web_current" &&
    !state.hasEquipmentSpecificNeed;
}


// Asking for a manual or naming a fault is not an explicit web request.
// That distinction is important on verified internal-source answers.
export function explicitlyRequestsPublicWeb(question: string) {
  const text = question.normalize("NFKC");
  return /\b(latest|current|today|online|web|internet|website|newest|aktuell(?:e[mnrs]?)?|heute|webseite|vigente|novedades|internet)\b/iu.test(text) ||
    /(جدیدترین|فعلی|امروز|آنلاین|اینترنت|وب|أحدث|اليوم|الويب|الإنترنت)/u.test(text);
}
