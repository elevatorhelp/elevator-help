import { searchArchiveText } from "./archive-text-search.ts";

const DAILY_CAP = 5;
const MAX_TTL_MS = 48 * 60 * 60 * 1000;

type ReadQuery = ReturnType<typeof searchArchiveText>;

// Authenticated, expiring opt-in. The dedicated binding must contain the
// approved fixed-size snapshot; never fall back to the main archive binding.
export function createArchiveTextPilot(env: any, authenticatedUser: string | null, now = () => new Date()) {
  const snapshot = env?.ARCHIVE_TEXT_PILOT_SNAPSHOT;
  const owner = env?.ARCHIVE_TEXT_PILOT_USER_ID;
  if (env?.ARCHIVE_TEXT_SEARCH_ENABLED !== "true" || typeof owner !== "string" ||
      !/^user_[A-Za-z0-9]{1,120}$/u.test(owner) || authenticatedUser !== owner ||
      typeof snapshot !== "string" || !/^[a-z0-9-]{8,64}$/u.test(snapshot)) return undefined;
  const db = env.ARCHIVE_TEXT_PILOT_DB;
  const expiry = env.ARCHIVE_TEXT_PILOT_EXPIRES_AT;
  if (!db?.prepare || db === env.CORTEX_DB || typeof expiry !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(expiry)) return undefined;
  const end = Date.parse(expiry);
  let attempted = false;
  return async (question: string, concepts: string[]): ReadQuery => {
    const current = now();
    const remaining = end - current.getTime();
    if (attempted || !Number.isFinite(remaining) || remaining <= 0 || remaining > MAX_TTL_MS) return [];
    attempted = true;
    try {
      // No refund after a lookup attempt: failures can still consume D1 reads.
      // UTC accounting matches the D1 free daily reset. One atomic statement
      // admits a query across concurrent Workers, not just this process.
      const admission = await db.prepare(`
        INSERT INTO archive_text_pilot_usage(usage_day, attempts)
        SELECT ?, 1 FROM archive_text_pilot_snapshot WHERE slot = 1 AND snapshot = ? AND sealed = 1
        ON CONFLICT(usage_day) DO UPDATE SET attempts = attempts + 1
          WHERE attempts < ?
        RETURNING attempts
      `).bind(current.toISOString().slice(0, 10), snapshot, DAILY_CAP).first();
      if (!Number.isInteger(admission?.attempts) || admission.attempts < 1 || admission.attempts > DAILY_CAP) {
        console.info("Archive text pilot", { outcome: "not_admitted" });
        return [];
      }
      console.info("Archive text pilot", { outcome: "admitted" });
      return await searchArchiveText(db, question, concepts);
    } catch {
      console.info("Archive text pilot", { outcome: "unavailable" });
      return [];
    }
  };
}
