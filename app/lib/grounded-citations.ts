import { extractClauseNumbers } from "./standard-identifiers.ts";

export type CitationEvidence = {
  text: string;
  citation?: { title: string; page: number };
};
export type EvidenceQuote = { index: number; quote: string };

export function buildGroundedCitations(
  evidence: CitationEvidence[], quotes: EvidenceQuote[], question: string,
) {
  const sources: { title: string; page: number; section?: string }[] = [];
  const requested = extractClauseNumbers(question);
  const seen = new Set<string>();
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  for (const { index, quote } of quotes) {
    if (!Number.isSafeInteger(index) || index < 1 || index > evidence.length ||
        typeof quote !== "string") continue;
    const item = evidence[index - 1];
    const c = item.citation;
    const matched = normalize(quote);
    if (!c || !Number.isSafeInteger(c.page) || c.page < 1 ||
        typeof c.title !== "string" || matched.length < 12 ||
        !normalize(item.text).includes(matched)) continue;
    // Never return a storage path, URL, source ID or an unverified model label.
    const name = c.title.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g,"").trim();
    if (!name || name.length > 240 || /[:<>]/.test(name)) continue;
    const quoted = extractClauseNumbers(matched);
    const section = requested.length === 1 && quoted.includes(requested[0])
      ? requested[0] : undefined;
    const key = JSON.stringify([name,c.page,section]);
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({
      title: name + " · p. " + c.page + (section ? " · § " + section : ""),
      page: c.page,
      ...(section ? { section } : {}),
    });
  }
  return sources;
}
