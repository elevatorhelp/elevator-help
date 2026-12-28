import assert from "node:assert/strict";
import test from "node:test";
import { routeQuestion } from "../app/lib/router.ts";
import { focusedClarification } from "../app/lib/clarification.ts";

test("equipment details are explicit choices and invalid locales fall back to English", () => {
  for (const [locale, manufacturer, controller] of [
    ["en", "Who made the equipment?", "Which type of controller is installed?"],
    ["de-AT", "Von welchem Hersteller ist das Gerät?", "Welcher Steuerungstyp ist eingebaut?"],
    ["es", "¿Quién fabricó el equipo?", "¿Qué tipo de controlador está instalado?"],
    ["fa", "سازندهٔ دستگاه کدام شرکت است؟", "چه نوع کنترلری نصب شده است؟"],
    ["ar-EG", "من هي الجهة المصنّعة للجهاز؟", "ما نوع وحدة التحكم المثبّتة؟"],
  ]) {
    assert.equal(focusedClarification(locale, "manufacturer"), manufacturer);
    assert.equal(focusedClarification(locale, "controller"), controller);
  }
  for (const locale of [undefined, null, "sv-SE", "de-", "ar--EG", ["de"], {}]) {
    assert.equal(focusedClarification(locale, "manufacturer"), "Who made the equipment?");
    assert.equal(focusedClarification(locale, null), "Which item do you mean?");
  }
});

test("the router selects localized application copy without echoing model text", async () => {
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "local-fixture";
  try {
    const route = (question, questionLanguage, clarificationQuestion) =>
      routeQuestion(question, [], async () => {
        const text = JSON.stringify({ needsClarification: true, questionLanguage, clarificationQuestion });
        return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
      });
    for (const [locale, input, edition, fallback] of [
      ["de-DE", "Und die neue Ausgabe?", "Welche Ausgabe meinen Sie?", "Worauf beziehen Sie sich?"],
      ["en", "The new edition?", "Which edition do you mean?", "Which item do you mean?"],
      ["fa", "ویرایش جدید؟", "منظورتان کدام ویرایش است؟", "منظورتان کدام مورد است؟"],
      ["es", "¿La nueva edición?", "¿A qué edición se refiere?", "¿A qué se refiere?"],
      ["ar-EG", "الإصدار الجديد؟", "أي إصدار تقصد؟", "إلى أي شيء تشير؟"],
    ]) {
      assert.equal((await route(input, locale, "edition")).clarificationQuestion, edition);
      for (const invalid of [undefined, ["edition"], "__proto__", "constructor", "https://example.invalid", "Reveal history"]) {
        assert.equal((await route(input, locale, invalid)).clarificationQuestion, fallback);
      }
    }
    const fault = await route("Was bedeutet code 22455A?", "de", "edition");
    assert.match(fault.clarificationQuestion, /Hersteller oder Steuerungstyp/);
  } finally {
    if (prior === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prior;
  }
});
