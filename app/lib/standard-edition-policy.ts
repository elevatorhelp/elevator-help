// Freshness is a property of a publisher-verified edition, not of matching
// clause text. There is deliberately no implicit "latest" status.
const freshnessHints: ReadonlyArray<readonly [string, RegExp]> = [
  ["de", /\b(?:aktuell(?:e[mnrs]?)?|geltend(?:e[mnrs]?)?|neueste[nmrs]?|derzeitig(?:e[mnrs]?)?|heutig(?:e[mnrs]?)?)\s+(?:DIN\s+|EN\s+|ISO\s+)?(?:norm\w*|standard\w*|fassung\w*|ausgabe\w*|richtlinie\w*|\d+)|\b(?:norm|standard|fassung|ausgabe)\s+(?:noch\s+)?in\s+Kraft\b/iu],
  ["es", /\b(?:norma[s]?|edición|versión|reglamento)\s+(?:vigente[s]?|actual(?:es)?|más\s+reciente[s]?|en\s+vigor)|\b(?:última|más reciente)\s+(?:edición|versión|norma)\b/iu],
  ["fa", /(?:نسخه|ویرایش|استاندارد|نورم)\s*(?:فعلی|جاری|کنونی|جدیدترین|به[‌\s-]*روز)|(?:آخرین|جدیدترین|به[‌\s-]*روزترین)\s*(?:نسخه|ویرایش|استاندارد|نورم)/u],
  ["ar", /(?:المعيار|المواصفة|الإصدار|النسخة|اللائحة)\s+(?:الحالي(?:ة)?|الساري(?:ة)?|النافذ(?:ة)?|الأحدث)|(?:أحدث|آخر)\s+(?:إصدار|طبعة|معيار)/u],
  ["en", /\b(?:current|latest|newest|most\s+recent|up[ -]to[ -]date)\s+(?:(?:DIN|EN|IEC|ISO)\s+){0,2}(?:standard\w*|edition\w*|version\w*|code\w*|regulation\w*|\d+)|\b(?:standard|edition|code|regulation)\s+(?:is\s+)?(?:currently\s+)?in\s+force\b/iu],
];
export function standardFreshnessLanguage(question: string): string | undefined {
  return freshnessHints.find(([, pattern]) => pattern.test(question.normalize("NFKC")))?.[0];
}
export function assertsUnverifiedEditionFreshness(text: string) {
  // Avoid rejecting non-normative "current" such as electrical current.
  const signals = [
    /\b(?:aktuell\w*|geltend\w*|neueste\w*|derzeit\w*)\s+(?:\w+\s+){0,2}(?:norm\w*|fassung\w*|ausgabe\w*|DIN\b|EN\b)/iu,
    /\b(?:nach|gemäß)\s+(?:der\s+)?(?:aktuellen|geltenden)\b/iu,
    /\b(?:current|latest|newest|most recent)\s+(?:\w+\s+){0,2}(?:standard\w*|edition\w*|code\w*|regulation\w*)\b/iu,
    /\b(?:edition|standard|regulation)\s+(?:is\s+)?(?:currently\s+)?in force\b/iu,
    /\b(?:norma|edición|versión|reglamento)\s+(?:actual|vigente|más reciente|en vigor)\b/iu,
    /(?:نسخه|ویرایش|استاندارد)\s*(?:فعلی|جاری|کنونی|جدیدترین)|(?:آخرین|جدیدترین)\s*(?:نسخه|ویرایش|استاندارد)/u,
    /(?:المعيار|المواصفة|الإصدار|النسخة)\s+(?:الحالي(?:ة)?|الساري(?:ة)?|النافذ(?:ة)?|الأحدث)|أحدث\s+(?:إصدار|طبعة)/u,
  ];
  return signals.some((pattern) => pattern.test(text.normalize("NFKC")));
}
export function unconfirmedEditionAnswer(language?: string | null) {
  const messages: Record<string, string> = {
    de: "Ich kann die aktuell geltende Ausgabe für diese Frage nicht sicher bestätigen und nenne deshalb keinen verbindlichen Wert. Wenn du eine konkrete Ausgabe meinst, nenne bitte ihre Bezeichnung und ihr Ausgabedatum.",
    en: "I can't verify the current edition for this question, so I won't give a binding value. If you mean a particular edition, please give its designation and date.",
    es: "No puedo verificar la edición vigente para esta consulta, así que no doy un valor obligatorio. Si te refieres a una edición concreta, indica su referencia y fecha.",
    fa: "ویرایش جاری برای این سؤال قابل تأیید نیست، پس مقدار الزام‌آور اعلام نمی‌کنم. اگر ویرایش مشخصی مدنظرت است، شناسه و تاریخش را بگو.",
    ar: "لا أستطيع التحقق من الإصدار الساري لهذا السؤال، لذلك لن أذكر قيمة ملزمة. إذا كنت تقصد إصدارًا محددًا، اذكر مرجعه وتاريخه.",
  };
  return messages[language?.toLowerCase().split("-")[0] ?? "en"] ?? messages.en;
}

export function unconfirmedStandardAnswer(language?: string | null) {
  const messages: Record<string, string> = {
    de: "Ich konnte die genaue Vorgabe für diese Frage nicht verifizieren. Deshalb nenne ich keinen verbindlichen Wert und keine unbestätigte Fundstelle.",
    en: "I couldn't verify the exact requirement for this question, so I won't give a binding value or an unconfirmed clause.",
    es: "No he podido verificar el requisito exacto, así que no doy un valor obligatorio ni una cláusula sin confirmar.",
    fa: "الزام دقیق برای این سؤال تأیید نشد، پس عدد الزام‌آور یا شمارهٔ بندِ تأییدنشده نمی‌دم.",
    ar: "لم أتمكن من التحقق من المتطلب الدقيق، لذلك لن أذكر قيمة ملزمة أو بندًا غير مؤكد.",
  };
  return messages[language?.toLowerCase().split("-")[0] ?? "en"] ?? messages.en;
}
