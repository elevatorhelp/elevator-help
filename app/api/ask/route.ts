import { nativeChips, pairedText, protocol } from "../../lib/native-search";
import { questionLocale } from "../../lib/question-locale";
import { reviewedCitationSource } from "../../lib/ingestion-official-citation";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextRequest, NextResponse } from "next/server";
import { routeQuestion } from "../../lib/router";
import { historyGuidance, historyItem, webMode, projectConversation } from "../../lib/conversation-context";
import {
  answerStandardsQuestion,
  isStandardsQuestion,
} from "../../lib/cortex-standards-engine";
import {
  retrieveInternalEvidence,
  shouldTryInternalRetrieval,
} from "../../lib/internal-retrieval";
import { requiresStandardSafetyCheck } from "../../lib/query-policy";
import { multilingualRetrievalFromEnv } from "../../lib/retrieval-backend";
import { publishedArchiveEnv } from "../../lib/ingestion-published-reader";
import { webSourceLabel, webUnavailable } from "../../lib/source-label";
import { authorizeChatRequest } from "../../lib/request-auth";
import { qa105PaidAnswer } from "../../lib/qa105-paid-answer";
import {
  allowAskRequest,
  createGeminiCallBudget,
  type FetchLike,
} from "../../lib/gemini-cost-control";
import {
  domainIdentityPrompt,
  protectedClaimsPrompt,
} from "../../lib/domain-pack";
import { shouldUsePublicWebFallback } from "../../lib/cortex-evidence-policy";
import {
  releaseDailyQuestion,
  reserveDailyQuestion,
  type DailyQuotaReservation,
} from "../../lib/daily-question-quota";
import {
  asksResponseProvenance,
  canonicalManufacturer,
  extractFaultCode,
  historyEvidenceLabel,
  isBareFaultCodeQuestion,
  manufacturerClarificationQuestion,
  resolveManufacturerClarification,
} from "../../lib/fault-context";

const MODEL = "gemini-3.6-flash";
type HistoryItem = {
  role?: string;
  content?: string;
  text?: string;
  mode?: string;
};

class GeminiDirectError extends Error {
  constructor() {
    super("GEMINI_DIRECT_HTTP_FAILURE");
    this.name = "GeminiDirectError";
  }
}

function logCount(n: unknown) {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 0x7fffffff ? n : 0;
}
function normalizeHistory(v: unknown): HistoryItem[] {
  return Array.isArray(v)
    ? v.slice(-10).filter((x: any) => x && typeof x === "object").map(historyItem)
    : [];
}
function historyText(h: HistoryItem[]) {
  return h
    .map((i) => {
      const r =
        i.role === "assistant" || i.role === "model" ? "Assistant" : "User";
      const t =
        typeof i.content === "string"
          ? i.content
          : typeof i.text === "string"
            ? i.text
            : "";
      const evidence =
        i.role === "assistant" ? historyEvidenceLabel(i.mode) : null;
      if (webMode(i.mode) && evidence) return `Assistant [response provenance: ${evidence}]`;
      return t.trim()
        ? `${r}${evidence ? ` [response provenance: ${evidence}]` : ""}: ${t.trim()}`
        : "";
    })
    .filter(Boolean)
    .join("\n");
}
function basePrompt(q: string, h: HistoryItem[], unverified = false) {
  return `${domainIdentityPrompt()}\nPRIMARY BEHAVIOR:\n- Understand natural, misspelled, incomplete, shorthand and mixed-language input.\n- Reply naturally in the language the user is using now. Preserve technical identifiers, manufacturer names and fault codes.\n- Maintain conversational context when relevant. Ordinary conversation works directly without retrieval.\n- Never expose internal filenames, storage locations, archive/Drive links or implementation details.\nTECHNICAL SAFETY / EVIDENCE:\n- Never invent any protected claim (${protectedClaimsPrompt()}).\n- If an exact source-specific or normative fact cannot be verified from evidence supplied by the application, say that the exact point cannot currently be verified.\n- Do not pretend retrieval succeeded when it did not.\n- When asked where a previous answer came from, use only the explicit response-provenance marker in RECENT CONVERSATION. If no marker is present, say that its provenance cannot be determined; never claim that manuals or internal documents were checked merely from your general knowledge.\n${unverified ? "- A specialist retrieval tool failed or returned no verified evidence for this turn. Do not present the requested specialist fact as verified or claim that manuals, catalogs, an internal library, or the web were checked." : ""}\nRECENT CONVERSATION:\n${historyText(h) || "(none)"}\nCURRENT USER MESSAGE:\n${q}\nReturn only the answer to the user.`;
}
const pairedRequest = Symbol();
type GeminiCallResult = {
  widget?: string;
  text: string;
};

// Support offsets are UTF-8 bytes within the indexed candidate part, not
// UTF-16 indices in the joined display string. Linkage is not proof of truth.
function validateWebSupport(candidate: any): void {
  const parts = candidate?.content?.parts;
  const meta = candidate?.groundingMetadata;
  const chunks = meta?.groundingChunks;
  const supports = meta?.groundingSupports;
  const invalid = (): never => { throw new Error("GEMINI_WEB_UNSUPPORTED"); };
  if ((candidate.finishReason !== undefined && candidate.finishReason !== "STOP") ||
      !Array.isArray(parts) || !parts.length || !Array.isArray(chunks) ||
      !Array.isArray(supports) || !supports.length) return invalid();

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const spans: { bytes: Uint8Array; covered: Uint8Array }[] = parts.map((part: any) => {
    if (typeof part?.text !== "string" || part.thought ||
        /[\uD800-\uDFFF]/u.test(part.text)) return invalid();
    const bytes = encoder.encode(part.text);
    return { bytes, covered: new Uint8Array(bytes.length) };
  });
  if (!parts.some((part: any) => /[\p{L}\p{N}]/u.test(part.text.replace(/Web-based\s*$/iu, "")))) return invalid();
  const linked = new Set<number>();
  for (const support of supports) {
    const seg = support?.segment;
    const refs = support?.groundingChunkIndices;
    if (!seg || typeof seg.text !== "string" || !seg.text.trim() ||
        !Array.isArray(refs) || !refs.length) return invalid();
    // Protobuf JSON may omit zero-valued indices.
    const { partIndex = 0, startIndex = 0, endIndex } = seg;
    if (![partIndex, startIndex, endIndex].every(Number.isSafeInteger) ||
        partIndex < 0 || partIndex >= spans.length || startIndex < 0 ||
        endIndex <= startIndex) return invalid();
    const { bytes, covered } = spans[partIndex];
    if (endIndex > bytes.length ||
        decoder.decode(bytes.subarray(startIndex, endIndex)) !== seg.text) return invalid();
    for (const index of refs) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= chunks.length) return invalid();
      linked.add(index);
    }
    covered.fill(1, startIndex, endIndex);
  }
  // Reject partial answers, including a supported fragment followed by an
  // unsupported claim. Ignore only whitespace.
  for (const { bytes, covered } of spans) {
    for (let j = 0; j < bytes.length; j++) {
      if (!covered[j] && ![9, 10, 13, 32].includes(bytes[j])) return invalid();
    }
  }

  for (const index of linked) {
    const uri = chunks[index]?.web?.uri;
    if (typeof uri !== "string" || !/^https:\/\/[^/]/i.test(uri) ||
        /[\s\\\p{Cc}]/u.test(uri)) return invalid();
    const url = new URL(uri);
    const host = url.hostname.replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) ||
        /\.(?:localhost|local|internal|lan|home|invalid)$/i.test(host)) return invalid();
  }
}

async function callGeminiResult(
  prompt: string,
  key: string,
  useWeb = false,
  fetchImpl: FetchLike = fetch,
  capability?: typeof pairedRequest,
) {
  if (useWeb && capability !== pairedRequest) throw new Error("WEB_DISPLAY_UNAVAILABLE");
  const body: any = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.25, maxOutputTokens: 3000 },
  };
  if (useWeb) body.tools = [{ google_search: {} }];
  const r = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!r.ok) {
    if (!useWeb) console.error("Gemini direct request failed", {
      httpStatus: r.status >= 400 && r.status <= 599 ? logCount(r.status) : 0,
    });
    throw new GeminiDirectError();
  }
  const d: any = await r.json();
  if (useWeb) {
    const candidate = d?.candidates?.[0];
    const parts = candidate?.content?.parts;
    const widget = candidate?.groundingMetadata?.searchEntryPoint?.renderedContent;
    const text = parts?.[0]?.text;
    const chips = nativeChips(widget);
    const queries = candidate?.groundingMetadata?.webSearchQueries;
    if (!Array.isArray(d?.candidates) || d.candidates.length !== 1 || candidate?.finishReason !== "STOP" ||
        !Array.isArray(parts) || parts.length !== 1 || !pairedText(text) ||
        sanitizeUserAnswer(text.trim()) !== text.trim() || isObviouslyIncomplete(text.trim()) ||
        !chips || !Array.isArray(queries) || queries.length !== chips.length ||
        chips.some(({label}, i) => queries[i] !== label))
      throw new Error("WEB_PAIR_UNAVAILABLE");
    validateWebSupport(candidate);
    return {text, widget};
  }
  const a = d?.candidates?.[0]?.content?.parts
    ?.map((p: any) => p?.text || "")
    .join("")
    .trim();
  if (!a) throw new Error(useWeb ? "GEMINI_WEB_EMPTY" : "GEMINI_DIRECT_EMPTY");
  const u = d?.usageMetadata || {};
  console.info(useWeb ? "Gemini web usage" : "Gemini direct usage", {
    model: MODEL,
    promptTokenCount: logCount(u.promptTokenCount),
    candidatesTokenCount: logCount(u.candidatesTokenCount),
    thoughtsTokenCount: logCount(u.thoughtsTokenCount),
    totalTokenCount: logCount(u.totalTokenCount),
    promptChars: logCount(prompt.length),
    answerChars: logCount(a.length),
  });
  return {
    text: a,
  };
}

async function callGemini(
  prompt: string,
  key: string,
  useWeb = false,
  fetchImpl: FetchLike = fetch,
) {
  return (await callGeminiResult(prompt, key, useWeb, fetchImpl)).text;
}
function needsPublicWeb(q: string) {
  const current =
    /\b(latest|current|today|online|web|internet|website|newest|aktuell|heute|online|webseite|internet)\b/i.test(
      q,
    ) || /(جدیدترین|فعلی|امروز|آنلاین|اینترنت|وب)/i.test(q);
  const docs =
    /\b(manual|datasheet|data\s*sheet|catalog(?:ue)?|handbuch|datenblatt|katalog|betriebsanleitung)\b/i.test(
      q,
    ) || /(دفترچه|کاتالوگ|دیتاشیت|راهنما)/i.test(q);
  const fault = /\b(?:fehler|fault|error|code)\s*[A-Z-]*\d{1,4}\b/i.test(q);
  const maker =
    /\b(Schindler|KONE|Otis|TKE|ThyssenKrupp|NEW\s*LIFT|Ziehl[-\s]*Abegg|Weber)\b/i.test(
      q,
    );
  return current || docs || (maker && fault);
}
function sanitizeUserAnswer(answer: string) {
  const t = answer.trim();
  const leak =
    t.toLowerCase().includes("context: no exact unverified tool data") ||
    t.toLowerCase().includes("language: german") ||
    t.toLowerCase().includes("verified internal evidence:") ||
    t.toLowerCase().includes("retrieved internal source evidence:") ||
    t.toLowerCase().includes("public web mode:") ||
    t.toLowerCase().includes("primary behavior:") ||
    t.toLowerCase().includes("current user message:");
  return leak ? "" : t;
}
function isObviouslyIncomplete(answer: string) {
  const t = answer.trim();
  if (!t) return true;
  return (
    /(?:\bbzw\.|\bz\.\s*b\.|\bor\s+|\band\s+|\boder\s+|\bund\s+|\bzu\s+ver\w*)$/i.test(
      t,
    ) ||
    /[,:;\-–—]$/.test(t) ||
    /\b(?:die bezeichnung steht für|folgende faktoren|zum beispiel|beispielsweise)\s*:?$/i.test(
      t,
    )
  );
}
async function safeDirectAnswer(
  q: string,
  k: string,
  h: HistoryItem[] = [],
  u = false,
  fetchImpl: FetchLike = fetch,
  historyOmitted = false,
) {
  const prompt = historyGuidance(historyOmitted) + basePrompt(q, h, u);
  const first = sanitizeUserAnswer(
    await callGemini(prompt, k, false, fetchImpl),
  );
  if (first && !isObviouslyIncomplete(first)) return first;
  if (first)
    console.error(
      "Gemini direct answer appears truncated; retrying once for a complete answer",
    );
  console.error(
    "Suppressed internal prompt/metadata leakage from Gemini answer",
  );
  const retryPrompt = `${prompt}\n\nRETRY INSTRUCTION:\nReturn a complete user-facing answer. Do not output instructions, metadata, context labels, analysis notes, prompt text, or private implementation details. Preserve the conversation context and the evidence/verification limits above.`;
  const retry = await callGemini(retryPrompt, k, false, fetchImpl);
  const clean = sanitizeUserAnswer(retry);
  if (!clean || isObviouslyIncomplete(clean))
    throw new Error("GEMINI_OUTPUT_UNSAFE");
  return clean;
}
type GroundedAnswer = {
  answer: string;
  evidence: { index: number; quote: string }[];
};
function parseGroundedAnswer(
  raw: string,
  evidence: { id: string; text: string }[],
  question: string,
): GroundedAnswer | null {
  let parsed: any;
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim());
  } catch {
    return null;
  }
  const answer =
    typeof parsed?.answer === "string" ? sanitizeUserAnswer(parsed.answer) : "";
  if (
    !answer ||
    isObviouslyIncomplete(answer) ||
    !Array.isArray(parsed?.evidence) ||
    !parsed.evidence.length
  )
    return null;
  const citations: GroundedAnswer["evidence"] = [];
  for (const item of parsed.evidence) {
    const index = item?.index;
    const quote = typeof item?.quote === "string" ? item.quote.trim() : "";
    const normalizedQuote = quote.replace(/\s+/g, " ").trim();
    const normalizedSource =
      evidence[index - 1]?.text.replace(/\s+/g, " ").trim() || "";
    if (
      !Number.isInteger(index) ||
      index < 1 ||
      index > evidence.length ||
      normalizedQuote.length < 12 ||
      !normalizedSource.includes(normalizedQuote)
    )
      return null;
    citations.push({ index, quote: normalizedQuote });
  }
  const faultCode = extractFaultCode(question);
  if (
    faultCode &&
    !citations.some(({ quote }) =>
      quote.toLowerCase().includes(faultCode.toLowerCase()),
    )
  )
    return null;
  return { answer, evidence: citations };
}
function safeError(q: string) {
  if (/[؀-ۿ]/.test(q))
    return "الان ارتباط مستقیم با هوش مصنوعی برقرار نشد. لطفاً همین پیام را یک بار دیگر بفرست.";
  if (/\b(du|dich|was|wie|wer|aufzug|fehler|schacht)\b/i.test(q))
    return "Die direkte KI-Verbindung hat gerade nicht geantwortet. Bitte sende dieselbe Nachricht noch einmal.";
  return "The direct AI connection did not respond just now. Please send the same message once more.";
}

function dailyQuotaError(q: string, limit: number) {
  if (/[؀-ۿ]/.test(q))
    return `سهمیهٔ ${limit} سؤال امروزت تمام شده است. فردا دوباره می‌توانی سؤال بپرسی.`;
  if (/\b(du|dich|was|wie|wer|aufzug|fehler|schacht)\b/i.test(q))
    return `Deine ${limit} Fragen für heute sind aufgebraucht. Morgen kannst du wieder fragen.`;
  if (/[¿¡]|\b(?:qué|cuál|cómo|código)\b/i.test(q))
    return `Has usado tus ${limit} preguntas de hoy. Podrás volver a preguntar mañana.`;
  return `Your ${limit} questions for today have been used. Please try again tomorrow.`;
}

const dailySignIn = "Please sign in to use your daily question allowance.";

function askFailure(question: string, status = 500, code?: unknown, daily?: {limit: number; remaining: number}) {
  const options = { status, headers: { "Cache-Control": "private, no-store" } };
  if (status === 429 && code === "DAILY_QUESTION_LIMIT_REACHED" && daily?.remaining === 0)
    return NextResponse.json({
      error: dailyQuotaError(question, daily.limit),
      diagnosticCode: "DAILY_QUESTION_LIMIT_REACHED", dailyQuestions: daily,
    }, options);
  const diagnosticCode =
    status === 401 && code === "DAILY_QUOTA_AUTH_REQUIRED" ? "DAILY_QUOTA_AUTH_REQUIRED" :
    status === 429 && code === "ASK_RATE_LIMITED" ? "ASK_RATE_LIMITED" : "ASK_FAILURE";
  const error = diagnosticCode === "DAILY_QUOTA_AUTH_REQUIRED" ? dailySignIn : safeError(question);
  return NextResponse.json({ error, diagnosticCode }, options);
}

async function proxyProductionAnswer(question: string, history: HistoryItem[]) {
  try {
    const response = await fetch("https://elevator.help/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Elevator-Preview-Proxy": "1",
      },
      body: JSON.stringify({ question, history }),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
    const q = record?.dailyQuestions;
    const daily = Number.isInteger(q?.limit) && q.limit >= 1 && q.limit <= 100 &&
      Number.isInteger(q.remaining) && q.remaining >= 0 && q.remaining <= q.limit
      ? { limit: q.limit, remaining: q.remaining } : undefined;
    if (!response.ok || !record || Object.hasOwn(record, "error") || Object.hasOwn(record, "diagnosticCode"))
      return askFailure(question, response.status >= 400 && response.status <= 599 ? response.status : 502,
        record?.diagnosticCode, daily);
    if (webMode(record.mode)) return NextResponse.json({ answer: webUnavailable(questionLocale(question)), sources: [], mode: "gemini_direct_unverified" });
    if (typeof record.answer !== "string" || !record.answer.trim() ||
        !["internal_evidence", "standards_verified", "planning_with_verified_standards", "clarification",
          "provenance_answer", "gemini_direct", "gemini_direct_unverified"].includes(record.mode))
      return askFailure(question, 502);
    return NextResponse.json({
      answer: record.answer, mode: record.mode, sources: [],
      ...(daily && { dailyQuestions: daily }),
      ...(record.mode === "standards_verified" && Array.isArray(record.standardsChecked) &&
        record.standardsChecked.every((value: unknown) => typeof value === "string") &&
        { standardsChecked: record.standardsChecked }),
    }, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return askFailure(question, 502);
  }
}

async function retrieveFaultEvidenceWithoutGemini(question: string) {
  const faultCode = extractFaultCode(question);
  const manufacturer = canonicalManufacturer(question);
  if (!faultCode || !manufacturer) return null;
  const route: any = {
    intent: "troubleshooting",
    evidenceNeed: "internal",
    questionLanguage: "de",
    preferredSourceLanguage: "de",
    manufacturer,
    productFamily: null,
    controller: null,
    faultCode,
    faultFamily: null,
    faultName: null,
    topics: [],
    components: [],
    confidence: "high",
    needsClarification: false,
    clarificationQuestion: null,
    searchStrategy: "filtered",
    normalizedQuestion: question,
    interpretation: null,
  };
  const env = publishedArchiveEnv(getCloudflareContext().env as any);
  const evidence = await retrieveInternalEvidence(
    question,
    route,
    (env as any).AI,
    (env as any).VECTORIZE,
    undefined,
    (env as any).CORTEX_DB,
  );
  const exact = evidence.find(
    (item) =>
      String(item.faultCode || "").toUpperCase() === faultCode ||
      item.text.toUpperCase().includes(faultCode),
  );
  return exact?.text || null;
}

export async function POST(request: NextRequest) {
  // Separate default-off QA fixture path. Ordinary ask is unchanged.
  if (process.env.QA105_PAID_APPROVAL !== undefined) {
    return qa105PaidAnswer(request,getCloudflareContext().env);
  }
  let question = "";
  let geminiBudget: ReturnType<typeof createGeminiCallBudget> | null = null;
  let runtimeEnv: any = null;
  let quotaReservation: DailyQuotaReservation | null = null;
  let successfulAnswerDelivered = false;
  const answerJson = (payload: Record<string, unknown>, counts = true) => {
    if (counts) successfulAnswerDelivered = true;
    return NextResponse.json({
      ...payload,
      ...(counts && quotaReservation
        ? {
            dailyQuestions: {
              limit: quotaReservation.limit,
              remaining: quotaReservation.remaining,
            },
          }
        : {}),
    }, { headers: { "Cache-Control": "private, no-store" } });
  };
  try {
    const authorization = await authorizeChatRequest(request);
    if (!authorization.ok) {
      return NextResponse.json(
        { error: authorization.error },
        { status: authorization.status },
      );
    }
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > 64_000) {
      return NextResponse.json(
        { error: "Request is too large." },
        { status: 413 },
      );
    }
    const body: any = await request.json();
    question = typeof body?.question === "string" ? body.question.trim() : "";
    if (!question)
      return NextResponse.json(
        { error: "Please enter a question." },
        { status: 400 },
      );
    if (question.length > 8_000)
      return NextResponse.json(
        { error: "Question is too long." },
        { status: 413 },
      );
    const history = normalizeHistory(
      body?.history ?? body?.messages ?? body?.conversation,
    );
    const env = publishedArchiveEnv(getCloudflareContext().env as any);
    runtimeEnv = env;
    const requesterKey =
      authorization.userId ||
      request.headers.get("cf-connecting-ip") ||
      "anonymous";
    if (!(await allowAskRequest(env, requesterKey))) {
      return NextResponse.json(
        { error: safeError(question), diagnosticCode: "ASK_RATE_LIMITED" },
        { status: 429 },
      );
    }
    const quota = await reserveDailyQuestion(
      env,
      authorization.userId,
    );
    if (quota.status === "authentication_required") {
      return NextResponse.json(
        {
          error: dailySignIn,
          diagnosticCode: "DAILY_QUOTA_AUTH_REQUIRED",
        },
        { status: 401 },
      );
    }
    if (quota.status === "limit_reached") {
      return NextResponse.json(
        {
          error: dailyQuotaError(question, quota.limit),
          diagnosticCode: "DAILY_QUESTION_LIMIT_REACHED",
          dailyQuestions: { limit: quota.limit, remaining: 0 },
        },
        { status: 429 },
      );
    }
    if (quota.status === "reserved") quotaReservation = quota.reservation;
    geminiBudget = createGeminiCallBudget(
      (env as any).GEMINI_MAX_CALLS_PER_QUESTION ??
        process.env.GEMINI_MAX_CALLS_PER_QUESTION,
    );
    const geminiFetch = geminiBudget.fetch;
    const routerFetch = geminiBudget.fetchWithReserve(4);
    const retrievalFetch = geminiBudget.fetchWithReserve(2);
    question = resolveManufacturerClarification(question, history) || question;
    if (isBareFaultCodeQuestion(question))
      return answerJson({
        answer: manufacturerClarificationQuestion(question),
        sources: [],
        mode: "clarification",
      }, false);
    const key = process.env.GEMINI_API_KEY;
    // QA-only Cloudflare bindings MUST NOT proxy a question into the public
    // Production answer route when an isolated QA worker has zero AI keys.
    // This is a strict gate: QA tests either have an explicitly authorized
    // model budget, or return a deterministic no-provider response.
    if (!key && (env as any).QA106_ISOLATED_BINDINGS === "qa106-pr100-v2-only") {
      return NextResponse.json(
        { error: "QA model is disabled.", diagnosticCode: "QA106_ISOLATED_NO_MODEL" },
        { status: 503 },
      );
    }
    if (!key) {
      try {
        const evidence = await retrieveFaultEvidenceWithoutGemini(question);
        if (evidence)
          return answerJson({
            answer: evidence,
            sources: [],
            mode: "internal_evidence",
          });
      } catch {
        console.error("Preview internal retrieval unavailable");
      }
      if (request.nextUrl.hostname !== "elevator.help")
        return proxyProductionAnswer(question, history);
      return NextResponse.json(
        { error: "AI is not configured." },
        { status: 500 },
      );
    }
    // No learning, provider request or generated substitute for unavailable web evidence.
    const unavailableWeb = (language?: string | null) => answerJson({
      answer: webUnavailable(language), mode: "gemini_direct_unverified", sources: [],
    });
    const acceptsPair = Boolean(authorization.userId) &&
      request.headers.get("origin") === request.nextUrl.origin &&
      request.headers.get("x-search-display") === protocol;
    let attempted = false;
    const search = async (q: string, context: HistoryItem[], language: string | null,
      standard: boolean, guidance = "", direct?: () => Promise<string>) => {
      if (!acceptsPair || attempted) return unavailableWeb(language);
      attempted = true;
      const prompt = guidance + basePrompt(q, context, false) + "\n" +
        (standard
          ? "STANDARD WEB FALLBACK: Check the claim against credible primary sources. Never present an uncertain normative value as verified."
          : "PUBLIC WEB MODE: Prefer authoritative primary sources. Never state normative numerical limits, standard clauses, mandatory safety values or exact test values. Omit unverified manufacturer specifics and qualify typical configurations. For safety-relevant work remind the user to verify with the manufacturer.") +
        " Use Google Search. Return a single complete plain-text paragraph in the user's language without markup, URLs or source labels.";
      try {
        const result = await callGeminiResult(prompt, key!, true, geminiFetch, pairedRequest);
        if (!result.widget) return unavailableWeb(language);
        return answerJson({
          mode: standard ? "standards_web_fallback" : "gemini_web",
          answer: result.text, widget: result.widget, label: webSourceLabel(language),
          protocol, sources: [],
        });
      } catch (error) {
        if (direct && error instanceof GeminiDirectError)
          return answerJson({ answer: await direct(), mode:"gemini_direct_unverified", sources:[] });
        return unavailableWeb(language);
      }
    };
    if (asksResponseProvenance(question))
      return answerJson({
        answer: await safeDirectAnswer(
          question,
          key,
          history,
          false,
          geminiFetch,
        ),
        sources: [],
        mode: "provenance_answer",
      });
    let preRoutedRoute: any = null;
    try {
      preRoutedRoute = await routeQuestion(question, history, routerFetch);
    } catch {
      console.error("Semantic routing unavailable");
    }
    let preRoutedEffective = preRoutedRoute?.normalizedQuestion || question;
    if (
      preRoutedRoute?.needsClarification &&
      preRoutedRoute?.clarificationQuestion
    )
      return answerJson({
        answer: preRoutedRoute.clarificationQuestion,
        sources: [],
        mode: "clarification",
      }, false);
    if (
      requiresStandardSafetyCheck(question) ||
      preRoutedRoute?.intent === "standard" ||
      preRoutedRoute?.evidenceNeed === "standard"
    ) {
      let route: any = preRoutedRoute;
      const effective = route?.normalizedQuestion || question;
      if (!route)
        return answerJson({
          answer: await safeDirectAnswer(
            effective,
            key,
            history,
            true,
            geminiFetch,
          ),
          sources: [],
          mode: "gemini_direct_unverified",
        });
      if (
        route?.intent === "standard" &&
        isStandardsQuestion(effective, route)
      ) {
        try {
          const env = publishedArchiveEnv(getCloudflareContext().env as any);
          const result = await answerStandardsQuestion(
            effective,
            { ...route, relevanceQuestion: question },
            key,
            (env as any).AI,
            (env as any).VECTORIZE,
            multilingualRetrievalFromEnv(env, key, retrievalFetch),
            geminiFetch,
            retrievalFetch,
            (env as any).CORTEX_DB,
            reviewedCitationSource(getCloudflareContext().env as any),
          );
          if (result.sufficient)
            return answerJson({
              answer: result.answer,
              sources: [],
              mode: "standards_verified",
              standardsChecked: result.checkedStandards,
            });
          return await search(effective, history, route.questionLanguage, true);
        } catch {
          console.error("Standards verification unavailable");
          return await search(effective, history, route.questionLanguage, true);
        }
      }
      preRoutedRoute = route;
      preRoutedEffective = effective;
    }

    if (preRoutedRoute) {
      let route: any = preRoutedRoute;
      const effective = route.normalizedQuestion || preRoutedEffective;
      if (route?.needsClarification && route?.clarificationQuestion)
        return answerJson({
          answer: route.clarificationQuestion,
          sources: [],
          mode: "clarification",
        }, false);
      const mustVerify =
        requiresStandardSafetyCheck(question) ||
        requiresStandardSafetyCheck(effective) ||
        route?.evidenceNeed === "standard" ||
        route?.intent === "standard";
      let verifiedStandardClaims: any[] = [];
      let standardsVerificationUnavailable = false;
      if (mustVerify && route) {
        try {
          const env = publishedArchiveEnv(getCloudflareContext().env as any);
          const result = await answerStandardsQuestion(
            effective,
            { ...route, relevanceQuestion: question },
            key,
            (env as any).AI,
            (env as any).VECTORIZE,
            multilingualRetrievalFromEnv(env, key, retrievalFetch),
            geminiFetch,
            retrievalFetch,
            (env as any).CORTEX_DB,
            reviewedCitationSource(getCloudflareContext().env as any),
          );
          if (route?.intent === "standard") {
            if (result.sufficient)
              return answerJson({
                answer: result.answer,
                sources: [],
                mode: "standards_verified",
                standardsChecked: result.checkedStandards,
              });
            return await search(effective, history, route.questionLanguage, true);
          }
          verifiedStandardClaims = Array.isArray(result.verifiedClaims)
            ? result.verifiedClaims
            : [];
          standardsVerificationUnavailable = !result.sufficient;
        } catch {
          standardsVerificationUnavailable = true;
          console.error("Resolved standards tool unavailable");
        }
      }
      const wantsInternal =
        route?.evidenceNeed === "internal" ||
        (route && shouldTryInternalRetrieval(route));
      let internalEvidenceAttemptedButUnavailable = false;
      if (wantsInternal) {
        try {
          const env = publishedArchiveEnv(getCloudflareContext().env as any);
          const evidence = await retrieveInternalEvidence(
            effective,
            route,
            (env as any).AI,
            (env as any).VECTORIZE,
            multilingualRetrievalFromEnv(env, key, retrievalFetch),
            (env as any).CORTEX_DB,
          );
          if (evidence.length) {
            const excerpts = evidence
              .map((x: any, i: number) => `Evidence ${i + 1}: ${x.text}`)
              .join("\n\n");
            const p = `${basePrompt(effective, history, false)}\n\nRETRIEVED INTERNAL SOURCE EVIDENCE:\n${excerpts}\n\nThese are raw source excerpts, not independently verified facts. Answer only claims supported by these excerpts. For each material factual claim, supply an exact supporting quote from the relevant excerpt. If the excerpts do not answer the question, return an empty answer. Exact normative/safety-critical numerical limits require the standards verifier path. A fault-code meaning or operational instruction explicitly stated in a matching manufacturer source excerpt may be answered, but attribute it naturally to the available source and do not add unsupported steps. Do not call an excerpt a manual, official documentation, or manufacturer documentation unless the excerpt itself establishes that provenance. When the question contains a fault code, at least one evidence quote MUST include the exact code plus enough surrounding source words to support the meaning. Never reveal internal files, storage, retrieval, filenames, scores or document names.\nReturn ONLY JSON: {"answer":"user-facing answer or empty string","evidence":[{"index":1,"quote":"exact verbatim substring from that evidence"}]}. Do not include quotes or indices in the user-facing answer.`;
            const raw = await callGemini(p, key, false, geminiFetch);
            const grounded = parseGroundedAnswer(raw, evidence, effective);
            if (grounded) {
              console.info("Internal answer evidence trace", {
                mode: "internal_evidence",
                evidenceCount: logCount(grounded.evidence.length),
                quoteMatched: true,
              });
              return answerJson({
                answer: grounded.answer,
                sources: [],
                mode: "internal_evidence",
              });
            }
            console.warn("Internal answer evidence trace", {
              mode: "internal_evidence_rejected",
              evidenceCount: logCount(evidence.length),
              quoteMatched: false,
            });
            internalEvidenceAttemptedButUnavailable = true;
          } else {
            internalEvidenceAttemptedButUnavailable = true;
          }
        } catch {
          internalEvidenceAttemptedButUnavailable = true;
          console.error("Internal retrieval unavailable");
        }
      }
      const wantsWeb = shouldUsePublicWebFallback({
        evidenceNeed: route?.evidenceNeed,
        explicitWebRequest: needsPublicWeb(effective),
        internalEvidenceMissing: internalEvidenceAttemptedButUnavailable,
        requiredVerificationMissing: standardsVerificationUnavailable,
      });
      if (wantsWeb) {
        const allowDirect = internalEvidenceAttemptedButUnavailable && !mustVerify &&
          route.evidenceNeed !== "web_current" && !needsPublicWeb(question) && !needsPublicWeb(effective);
        if (!allowDirect) return await search(effective, history, route.questionLanguage, false);
        const { history: fallbackHistory, historyOmitted } = projectConversation(history);
        // Older clients keep the existing unverified direct path on eligible internal misses only.
        if (acceptsPair) return await search(effective, fallbackHistory, route.questionLanguage, false,
          historyGuidance(historyOmitted),
          () => safeDirectAnswer(effective, key, fallbackHistory, true, geminiFetch, historyOmitted));
        return answerJson({
          answer: await safeDirectAnswer(effective, key, fallbackHistory, true, geminiFetch, historyOmitted),
          mode: "gemini_direct_unverified", sources: [],
        });
      }
      if (verifiedStandardClaims.length) {
        const verifiedFacts = verifiedStandardClaims
          .map((x: any) => `${x.standard} ${x.clause}: ${x.text}`)
          .join("\n");
        const p = `${basePrompt(effective, history, false)}\n\nDETERMINISTICALLY VERIFIED STANDARD CLAIMS:\n${verifiedFacts}\n\nUse these verified claims as constraints/facts while answering the user's planning/design question. Preserve the planning intent. Do not add or infer any exact normative value that is not contained in these verified claims. Do not mention internal verification mechanics.`;
        return answerJson({
          answer: await callGemini(
            p +
              "\n\nReturn only a complete user-facing planning/design answer.",
            key,
            false,
            geminiFetch,
          ),
          sources: [],
          mode: "planning_with_verified_standards",
        });
      }
      return answerJson({
        answer: await safeDirectAnswer(
          effective,
          key,
          history,
          internalEvidenceAttemptedButUnavailable ||
            standardsVerificationUnavailable,
          geminiFetch,
        ),
        sources: [],
        mode:
          internalEvidenceAttemptedButUnavailable ||
          standardsVerificationUnavailable
            ? "gemini_direct_unverified"
            : "gemini_direct",
      });
    }

    if (needsPublicWeb(question)) {
      const language = questionLocale(question);
      return await search(question, history, language, false);
    }
    return answerJson({
      answer: await safeDirectAnswer(
        question,
        key,
        history,
        false,
        geminiFetch,
      ),
      sources: [],
      mode: "gemini_direct",
    });
  } catch {
    console.error("Ask API failure");
    return askFailure(question);
  } finally {
    if (quotaReservation && !successfulAnswerDelivered && runtimeEnv) {
      try {
        await releaseDailyQuestion(runtimeEnv, quotaReservation);
      } catch {
        console.error("Failed to release unsuccessful daily quota reservation");
      }
    }
    if (geminiBudget) {
      const { limit, used, remaining } = geminiBudget.snapshot();
      console.info("Gemini request budget", {
        limit: logCount(limit), used: logCount(used), remaining: logCount(remaining),
      });
    }
  }
}
