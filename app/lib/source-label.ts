const WEB_SOURCE_LABELS: Record<string, string> = {
  de: "Quelle: Web-Recherche",
  en: "Source: Web research",
  es: "Fuente: búsqueda web",
  fa: "منبع: جست‌وجوی وب",
  ar: "المصدر: بحث على الويب",
};

const WEB_UNAVAILABLE: Record<string, string> = {
  de: "Die Websuche ist vorübergehend nicht verfügbar.",
  en: "Web search is temporarily unavailable.",
  es: "La búsqueda web no está disponible temporalmente.",
  fa: "جست‌وجوی وب موقتاً در دسترس نیست.",
  ar: "البحث على الويب غير متاح مؤقتًا.",
};

export function webUnavailable(language?: string | null) {
  const primary = String(language || "en").trim().toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(WEB_UNAVAILABLE, primary) ? WEB_UNAVAILABLE[primary] : WEB_UNAVAILABLE.en;
}

export function webSourceLabel(language?: string | null) {
  const primary = String(language || "en")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return Object.hasOwn(WEB_SOURCE_LABELS, primary) ? WEB_SOURCE_LABELS[primary] : WEB_SOURCE_LABELS.en;
}

export function addWebSourceLabel(
  answer: string,
  language?: string | null,
) {
  const clean = answer
    .trim()
    .replace(
      /\s*(?:Web-based|Quelle:\s*Web-Recherche|Source:\s*Web research|Fuente:\s*búsqueda web|منبع:\s*جست‌وجوی وب|المصدر:\s*بحث على الويب)\s*$/iu,
      "",
    )
    .trim();
  return `${clean}\n\n${webSourceLabel(language)}`;
}
