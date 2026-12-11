import {
  onlyUnsupersededLegacyRows,
  type ArchiveEvidenceRow,
} from "./archive-evidence-index.ts";

const common = new Set(
  "der die das den dem des ein und von zum zur mit für auf ist sind was wie bis the and for del las los oder eine einer eines einem einen nach laut muss darf welche welcher zwischen über aktuelle aktueller aktuell genau gemäß question where which with what from should between about current latest according normative standard regulation between para según actual entre و یا طبق برای چیست بین که باید استاندارد الحالي وفق بين على كيف حسب".split(" "),
);

function searchTerms(values: string[], limit: number) {
  const tokens = values
    .slice(0, 10)
    .flatMap((value) => value.slice(0, 700).normalize("NFKC").toLowerCase().match(/\p{L}[\p{L}\p{M}]{2,39}/gu) ?? [])
    .filter((token) => !common.has(token));
  return [...new Set(tokens)].slice(0, limit);
}

function fold(term: string) {
  return term.normalize("NFD").replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").normalize("NFC");
}

function adjacentCompounds(question: string) {
  const pattern = /(?<![\p{L}\p{M}])(\p{Script=Latin}{3,24})(?=\s+(\p{Script=Latin}{3,24})(?![\p{L}\p{M}]))/gu;
  return [...question.slice(0, 700).normalize("NFKC").toLowerCase().matchAll(pattern)]
    .filter(([, first, second]) => !common.has(first) && !common.has(second))
    .slice(0, 8)
    .map(([, first, second]) => [fold(first), fold(second)] as const)
    .filter(([first, second]) => first !== second && first.length + second.length <= 39);
}

function hasTwoIndependentMatches(
  text: string,
  terms: string[],
  compounds: ReadonlyArray<readonly [string, string]>,
  eligible: Set<string>,
) {
  const present = new Set((text.normalize("NFKC").toLowerCase().match(/\p{L}[\p{L}\p{M}]{2,39}/gu) ?? []).map(fold));
  const used = new Set(terms.filter((term) => eligible.has(term) && present.has(term)));
  let count = used.size;
  if (count >= 2) return true;
  for (const [first, second] of compounds) {
    if (used.has(first) || used.has(second) ||
        !eligible.has(first + second) || !present.has(first + second)) continue;
    used.add(first);
    used.add(second);
    if (++count >= 2) return true;
  }
  return false;
}

// Use D1's measured counters, not the term-postings estimate. No query terms,
// document identifiers, excerpts, or user information in the telemetry.
function noteD1LookupCost(stage: "vocabulary" | "rank", result: any) {
  const reads = result?.meta?.rows_read;
  const writes = result?.meta?.rows_written;
  if (!Number.isSafeInteger(reads) || reads < 0 ||
      !Number.isSafeInteger(writes) || writes < 0) return;
  console.info("Text lookup database usage", { stage, rowsRead: reads, rowsWritten: writes });
}

export async function searchArchiveText(
  db: any,
  question: string,
  concepts: string[],
  limit = 12,
) {
  if (!db?.prepare) return [];
  const terms = [...new Set([...searchTerms(concepts, 6), ...searchTerms([question], 10)].map(fold))];
  const compounds = adjacentCompounds(question);
  if (terms.length < 2) return [];
  const cap = Math.max(1, Math.min(20, limit));
  try {
    // Limit postings before asking SQLite to rank: LIMIT alone does not stop
    // BM25 from examining every hit of a generic word.
    const probes = [...new Set([...terms, ...compounds.map(([first, second]) => first + second)])];
    const vocab = await db.prepare(`
      SELECT term, doc FROM archive_chunk_text_vocab
      WHERE term IN (${probes.map(() => "?").join(",")})
      ORDER BY doc, term
    `).bind(...probes).all();
    noteD1LookupCost("vocabulary", vocab);
    const chosen: string[] = [];
    let postingBudget = 2_000;
    for (const row of vocab?.results || []) {
      const term = row?.term;
      const count = Number(row?.doc);
      if (typeof term !== "string" || !probes.includes(term) ||
          !Number.isSafeInteger(count) || count < 1 || count > postingBudget) continue;
      chosen.push(term);
      postingBudget -= count;
    }
    if (!chosen.length) return [];
    const match = chosen.map((term) => `"${term}"`).join(" OR ");
    const found = await db.prepare(`
      SELECT c.*, NULL AS identifier_labels, 0 AS matched_identifiers
      FROM archive_chunk_text_fts
      JOIN archive_chunks c ON c.rowid = archive_chunk_text_fts.rowid
      WHERE archive_chunk_text_fts MATCH ? AND c.content_type = 'standard'
      ORDER BY bm25(archive_chunk_text_fts), c.source_file_id, c.page, c.chunk_index
      LIMIT ?
    `).bind(match, cap * 2).all();
    noteD1LookupCost("rank", found);
    // A broad OR retrieves candidates; a single shared word is not enough
    // to send a passage to answer verification. A split compound counts once.
    const eligible = new Set(chosen);
    const relevant = ((found?.results || []) as ArchiveEvidenceRow[]).filter((row) =>
      typeof row.text === "string" && hasTwoIndependentMatches(row.text, terms, compounds, eligible));
    const rows = await onlyUnsupersededLegacyRows(db, relevant);
    return rows.slice(0, cap);
  } catch (error) {
    // The feature may be deployed before its separately approved index.
    if (!/no such table:\s*(?:main\.)?archive_chunk_text_(?:fts|vocab)/i.test(String(error))) {
      console.warn("Archive text lookup unavailable");
    }
    return [];
  }
}
