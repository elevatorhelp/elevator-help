// Locale hints for application copy only. Never infer intent or change the question.
export function validLocale(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const locale = new Intl.Locale(value);
    if (!locale.language || ["und", "mul", "zxx"].includes(locale.language)) return null;
    return locale.toString();
  } catch {
    return null;
  }
}

// Distinctive question words, independent of subject matter. Shared script,
// numbers and punctuation do not establish a language.
const hints: ReadonlyArray<readonly [string, ReadonlySet<string>]> = [
  ["ar", new Set(["كيف", "ماذا", "لماذا", "أين", "متى", "ماهو"])],
  ["fa", new Set(["چگونه", "چرا", "چطور", "چیست", "کدام", "آیا", "کجاست", "چقدر"])],
  ["de", new Set(["wie", "warum", "welche", "welcher", "welches", "wieviel", "wann", "wieso"])],
  ["en", new Set(["how", "why", "what", "which", "where", "when"])],
  ["es", new Set(["cómo", "qué", "cuál", "cuáles", "dónde", "cuándo", "cuánto", "cuánta"])],
];

export function questionLocale(question: string): string | null {
  const tokens = question.normalize("NFC").toLowerCase()
    .match(/[\p{L}\p{M}\p{N}\p{Pc}\p{Pd}\u200c\u200d]+/gu) ?? [];
  const matches = hints.filter(([, words]) => tokens.some(token => words.has(token)));
  return matches.length === 1 ? matches[0][0] : null;
}
