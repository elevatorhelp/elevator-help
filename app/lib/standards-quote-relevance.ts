// Evidence-side veto, not a second reasoning model. We can reject a quote
// when a competing clause demonstrably covers the same question plus an
// explicit feature that the selected quote misses. We do not infer synonyms,
// domain meaning, source language, or applicable editions from string scores.
type Section = { clause: string; text: string };

const sectionStart =
  /(?:^|[\r\n]+|[.!?。]\s+)[ \t]*((?:[A-Z]{1,2}\.\d+(?:\.\d+){0,6}|\d+(?:\.\d+){1,6}))(?:[.)])?[\t ]+(?=[\p{L}\p{M}])/giu;
const common = new Set(
  ("was ist sind die der das ein eine wird werden wie weil nach laut gemaß gemäß welche welcher welcher welchen " +
    "what which how does from about when there where following clause section according " +
    "que cual como segun sobre para del los las una por en " +
    "بند کدام برای طبق مطابق چیست چقدر این اون الذي التي كيف ماهو على حسب حسبما وفق").split(" "),
);
const compact = (value: string) => value.replace(/\s+/gu, " ").trim();

export function numberedEvidenceSections(text: string): Section[] {
  const starts = [...text.matchAll(sectionStart)]
    // A wrapped line starting with a measurement is not a section heading.
    .filter((hit) => !/^(?:mm|cm|m|km|g|kg|t|ms|s|min|h|Hz|kHz|A|V|W|kW|N|kN|Pa|kPa|MPa)(?![\p{L}\p{M}])/u
      .test(text.slice(hit.index! + hit[0].length)))
    .map((hit) => ({
      clause: hit[1].toUpperCase(),
      // Start at the label, not at the preceding sentence punctuation.
      pos: hit.index + hit[0].indexOf(hit[1]),
    }));
  return starts.map(({ clause, pos }, i) => ({
    clause,
    text: text.slice(pos, starts[i + 1]?.pos),
  }));
}

export function quoteFitsNumberedSection(text: string, clause: string, quote: string) {
  const sections = numberedEvidenceSections(text);
  // Unstructured PDF text is not affirmative boundary evidence. Preserve the
  // existing exact-quote/parsed-clause checks when no headings are recoverable.
  if (!sections.length) return true;
  return sections.some((section) => section.clause === clause.toUpperCase() &&
    compact(section.text).includes(quote));
}

function words(value: string) {
  const raw = value.normalize("NFKC").toLowerCase().normalize("NFD")
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").normalize("NFC");
  return [...new Set((raw.match(/\p{L}[\p{L}\p{M}]{2,44}/gu) ?? [])
    .filter((word) => !common.has(word)))];
}

// Equal whole words are preferred. A shared whole-form at a word edge, or a
// sufficiently long suffix-to-prefix bridge between two longer words, is a
// weaker controlled signal for inflections and compounds. It contributes only
// to a comparison against an independently supported competitor.
function edgeMatch(anchor: string, word: string) {
  if (anchor === word) return true;
  const [shorter, longer] = anchor.length < word.length ? [anchor, word] : [word, anchor];
  if (shorter.length >= 5 && (longer.startsWith(shorter) || longer.endsWith(shorter)))
    return true;
  if (anchor.length < 6 || word.length < 6) return false;
  for (let n = Math.min(7, shorter.length - 2); n >= 3; n--) {
    const suffix = anchor.slice(-n);
    const prefix = anchor.slice(0, n);
    if ((word.startsWith(suffix) && !common.has(suffix)) ||
        (word.endsWith(prefix) && !common.has(prefix))) return true;
  }
  return false;
}

function cover(anchors: string[], passage: string) {
  const terms = words(passage);
  const hits = new Set<string>();
  for (const anchor of anchors) {
    if (terms.some((term) => edgeMatch(anchor, term))) hits.add(anchor);
  }
  return hits;
}

export function competingSectionFitsQuestionBetter(
  question: string, clause: string, quote: string, evidenceTexts: readonly string[],
) {
  // Document family IDs can otherwise look like natural-language anchors.
  const anchors = words(question.replace(/\b[A-Z]{2,12}(?:[ _-]+[A-Z]{2,12}){0,2}[ _-]*\d+[\d\s:/–—_-]*/gu, " ")).slice(0, 24);
  if (anchors.length < 3) return false;
  const covered = cover(anchors, quote);
  // No comparable overlap can be a translation; do not pretend lexical
  // matching is cross-language entailment.
  if (covered.size < 2) return false;
  for (const text of evidenceTexts) {
    for (const peer of numberedEvidenceSections(text)) {
      if (peer.clause === clause.toUpperCase()) continue;
      const support = cover(anchors, peer.text);
      if (support.size > covered.size && [...covered].every((anchor) => support.has(anchor)))
        return true;
    }
  }
  return false;
}
