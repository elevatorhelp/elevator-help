export type ContextItem = {
  role?: string;
  content?: string;
  text?: string;
  mode?: string;
};

const limit = 500;
const omitted = "[…]";

function clippedPrefix(text: string) {
  // Never finish a clipped turn with a fragment of a value, unit or identifier.
  // Keep only completed sentences. No safe break means no usable prefix.
  const room = limit - omitted.length - 1;
  for (let end = room; end > 0; end--) {
    if (text[end] !== " " || !/[.!?。！？؟]/u.test(text[end - 1])) continue;
    if (text[end - 1] === "." && /[\p{N}.]/u.test(text[end - 2])) continue;
    return text.slice(0, end) + " " + omitted;
  }
  return omitted;
}

export function projectConversation(items: ContextItem[]) {
  let historyOmitted = items.length > 6;
  const history = items.slice(-6).map(({ role, mode, content, text }) => {
    const raw = typeof content === "string" ? content : typeof text === "string" ? text : "";
    const normalized = raw.replace(/\s+/g, " ").trim();
    const clipped = normalized.length > limit;
    if (clipped) historyOmitted = true;
    return { role, mode, content: clipped ? clippedPrefix(normalized) : normalized };
  }).filter(item => item.content);
  return { history, historyOmitted };
}

export function historyGuidance(historyOmitted: boolean) {
  return historyOmitted
    ? "Some earlier conversation is omitted. Use only visible context. Never guess missing qualifiers or ask for clarification solely because history is incomplete.\n"
    : "";
}

export function webMode(mode: unknown) {
  return mode === "gemini_web" || mode === "standards_web_fallback";
}

// Whitelist only the mode for old web replies, never their payload or links.
export function historyItem(item: ContextItem): ContextItem {
  if (webMode(item.mode)) {
    return item.role === "assistant" || item.role === "model"
      ? { role: "assistant", mode: item.mode }
      : {};
  }
  return { role: item.role, mode: item.mode, content: item.content ?? item.text };
}
