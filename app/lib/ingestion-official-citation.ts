import { extractClauseNumbers } from "./standard-identifiers.ts";

function normalizedWords(value: string) {
  return value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
}

function validLabel(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() &&
    value.length > 0 && value.length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(value);
}

type OfficialEvidence = {
  logical_id: string;
  document_id: string;
  generation: number;
  source_fingerprint: string;
  text: string;
  reference: string;
  edition: string;
  clause: string;
  page: number;
  revision_candidate: number;
  active: number;
};

type CitationDatabase = {
  __immutableReadGate?: boolean;
  __mapRevisionReadGate?: boolean;
  prepare(sql: string): { bind(...args: unknown[]): { all(): Promise<{results: unknown[]}> } };
};

export type ReviewedCitationSource = { db: CitationDatabase; scope: string };

export function reviewedCitationSource(env: Record<string, unknown>): ReviewedCitationSource | undefined {
  const db = env.OFFICIAL_CITATION_DB as CitationDatabase | undefined;
  const scope = env.OFFICIAL_CITATION_SCOPE;
  if (env.OFFICIAL_CITATION_ENABLED === "true" && typeof db?.prepare === "function" &&
      typeof scope === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(scope)) {
    return { db, scope };
  }
}

export async function resolveOfficialCitation(
  db: CitationDatabase | undefined,
  question: string,
  clauses: string[],
  reviewedScope?: string,
): Promise<{ matched: boolean; evidence?: OfficialEvidence }> {
  if (!db || (reviewedScope === undefined && !db.__immutableReadGate)) return { matched: false };
  if (reviewedScope !== undefined && clauses.length !== 1) return { matched: false };
  const words = normalizedWords(question);
  const keys = new Set<string>();
  for (let start = 0; start < words.length; start++) {
    for (let length = 2; length <= 12 && start + length <= words.length; length++) {
      const phrase = words.slice(start, start + length).join(" ");
      if (phrase.length > 120) break;
      keys.add(phrase);
    }
  }
  if (!keys.size) return { matched: false };
  try {
    const { results } = await db.prepare(`
      SELECT c.*, e.text, p.document_id IS NOT NULL AS active,
        ${db.__mapRevisionReadGate ? `EXISTS (
          SELECT 1 FROM ingestion_v2_map_revision_candidates r WHERE r.document_id=c.document_id
        )` : "0"} AS revision_candidate
      FROM ingestion_v2_official_citations c
      LEFT JOIN ingestion_v2_publications p ON p.document_id=c.document_id
        AND p.active_generation=c.generation AND p.source_fingerprint=c.source_fingerprint
      LEFT JOIN ingestion_v2_staged_evidence e ON e.document_id=c.document_id
        AND e.generation=c.generation AND e.logical_id=c.logical_id
        AND e.source_fingerprint=c.source_fingerprint AND e.page=c.page
      WHERE c.reference_key IN (SELECT value FROM json_each(?))
      ${reviewedScope === undefined ? "" : `AND EXISTS (
        SELECT 1 FROM ingestion_official_citation_reviews a
        WHERE a.publication_scope=? AND a.document_id=c.document_id
          AND a.generation=c.generation AND a.logical_id=c.logical_id
          AND a.source_fingerprint=c.source_fingerprint AND a.reference_key=c.reference_key
          AND a.reference=c.reference AND a.edition=c.edition AND a.clause=c.clause AND a.page=c.page
      )`}
      LIMIT 257
    `).bind(JSON.stringify([...keys]), ...(reviewedScope === undefined ? [] : [reviewedScope])).all();
    const rows = results as OfficialEvidence[];
    if (!rows.length) return { matched: false };
    const active = rows.filter(row => row.active);
    const owners = new Set(active.map(({document_id, generation, source_fingerprint, reference, edition}) =>
      JSON.stringify([document_id, generation, source_fingerprint, reference, edition])));
    if (rows.length === 257 || owners.size !== 1 || clauses.length !== 1 ||
        active.some(row => row.revision_candidate || !row.text || !validLabel(row.edition) ||
          !validLabel(row.reference) || !Number.isSafeInteger(row.page) || row.page < 1 ||
          (reviewedScope !== undefined && !/^[a-f0-9]{64}$/.test(row.source_fingerprint)))) {
      return { matched: true };
    }
    const wordsWithBoundaries = " " + words.join(" ") + " ";
    const selected = active.filter(row => wordsWithBoundaries.includes(
      " " + normalizedWords(row.reference + " " + row.edition).join(" ") + " ",
    ) && row.clause === clauses[0] &&
      extractClauseNumbers(row.text).includes(row.clause));
    return { matched: true, evidence: selected.length === 1 ? selected[0] : undefined };
  } catch {
    // Older databases have no official-citation table. Existing standard retrieval remains available.
    return { matched: false };
  }
}
