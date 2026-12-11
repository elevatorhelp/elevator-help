// The tool request and answer prose are not proof that Search grounded any
// output. Gemini associates exact answer spans with grounded source indices.
// This checks provider attribution only, not the authority of the source or
// all claims in an answer. Do not fetch, follow, or expose URLs here.
export function hasAttributedWebSpan(
  parts: ReadonlyArray<string>,
  metadata: any,
) {
  if (!Array.isArray(metadata?.webSearchQueries) ||
      !metadata.webSearchQueries.some((q: unknown) => typeof q === "string" && q.trim()))
    return false;
  const chunks = metadata?.groundingChunks;
  const supports = metadata?.groundingSupports;
  if (!Array.isArray(chunks) || !Array.isArray(supports)) return false;
  return supports.slice(0, 100).some((support: any) => {
    const segment = support?.segment;
    if (typeof segment?.text !== "string" || segment.text.trim().length < 12)
      return false;
    const index = segment.partIndex ?? 0;
    if (!Number.isInteger(index) || index < 0 || !parts[index]) return false;
    if (segment.startIndex !== undefined || segment.endIndex !== undefined) {
      // Google offsets are bytes in the original UTF-8 part.
      const bytes = new TextEncoder().encode(parts[index]);
      const start = segment.startIndex ?? 0;
      const end = segment.endIndex;
      if (!Number.isInteger(start) || !Number.isInteger(end) ||
          start < 0 || start >= end || end > bytes.length) return false;
      if (new TextDecoder().decode(bytes.subarray(start, end)) !== segment.text)
        return false;
    } else if (!parts[index].includes(segment.text)) {
      return false;
    }
    if (!Array.isArray(support.groundingChunkIndices)) return false;
    return support.groundingChunkIndices.slice(0, 50).some((i: unknown) => {
      if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= chunks.length)
        return false;
      const uri = chunks[i]?.web?.uri;
      if (typeof uri !== "string" || uri.length > 6000) return false;
      try {
        const url = new URL(uri);
        return url.protocol === "https:" && !url.username && !url.password &&
          !url.port && /\.[a-z]{2,}$/iu.test(url.hostname) &&
          !/\.(?:localhost|local|internal|test|invalid)$/iu.test(url.hostname);
      } catch {
        return false;
      }
    });
  });
}

export function unconfirmedWebAnswer(language?: string | null) {
  const values: Record<string, string> = {
    de: "Ich konnte für diese Frage keine belastbare Webquelle bestätigen.",
    en: "I couldn't confirm a reliable web source for this question.",
    es: "No pude confirmar una fuente web fiable para esta pregunta.",
    fa: "برای این سؤال نتونستم منبع وب قابل اتکایی تأیید کنم.",
    ar: "لم أتمكن من تأكيد مصدر موثوق على الويب لهذا السؤال.",
  };
  return values[(language ?? "en").toLowerCase().split(/[-_]/u)[0]] ?? values.en;
}
