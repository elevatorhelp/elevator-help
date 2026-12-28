// The router selects one missing detail. Only application-owned copy reaches the user.
const questions = {
  en: {
    subject: "Which item do you mean?",
    edition: "Which edition do you mean?",
    dimension: "Which dimension do you mean?",
    location: "Where is the project located?",
    date: "Which date applies to your project?",
    model: "Which model are you referring to?",
    manufacturer: "Who made the equipment?",
    controller: "Which type of controller is installed?",
  },
  de: {
    subject: "Worauf beziehen Sie sich?",
    edition: "Welche Ausgabe meinen Sie?",
    dimension: "Welches Maß meinen Sie?",
    location: "Wo befindet sich das Projekt?",
    date: "Welches Datum ist für Ihr Projekt maßgeblich?",
    model: "Welches Modell meinen Sie?",
    manufacturer: "Von welchem Hersteller ist das Gerät?",
    controller: "Welcher Steuerungstyp ist eingebaut?",
  },
  es: {
    subject: "¿A qué se refiere?",
    edition: "¿A qué edición se refiere?",
    dimension: "¿A qué medida se refiere?",
    location: "¿Dónde se ubica el proyecto?",
    date: "¿Qué fecha corresponde a su proyecto?",
    model: "¿A qué modelo se refiere?",
    manufacturer: "¿Quién fabricó el equipo?",
    controller: "¿Qué tipo de controlador está instalado?",
  },
  fa: {
    subject: "منظورتان کدام مورد است؟",
    edition: "منظورتان کدام ویرایش است؟",
    dimension: "منظورتان کدام بُعد است؟",
    location: "پروژه در کجا قرار دارد؟",
    date: "چه تاریخی برای پروژه شما ملاک است؟",
    model: "منظورتان کدام مدل است؟",
    manufacturer: "سازندهٔ دستگاه کدام شرکت است؟",
    controller: "چه نوع کنترلری نصب شده است؟",
  },
  ar: {
    subject: "إلى أي شيء تشير؟",
    edition: "أي إصدار تقصد؟",
    dimension: "أي بُعد تقصد؟",
    location: "أين يقع المشروع؟",
    date: "ما التاريخ المعتمد لمشروعك؟",
    model: "أي طراز تقصد؟",
    manufacturer: "من هي الجهة المصنّعة للجهاز؟",
    controller: "ما نوع وحدة التحكم المثبّتة؟",
  },
};

export function focusedClarification(language: unknown, detail: unknown) {
  let locale = "en";
  if (typeof language === "string") {
    try {
      locale = new Intl.Locale(language).language;
    } catch {
      // Malformed tags must not select copy by prefix alone.
    }
  }
  const copy = Object.prototype.hasOwnProperty.call(questions, locale)
    ? questions[locale as keyof typeof questions]
    : questions.en;
  return typeof detail === "string" && Object.prototype.hasOwnProperty.call(copy, detail)
    ? copy[detail as keyof typeof copy]
    : copy.subject;
}
