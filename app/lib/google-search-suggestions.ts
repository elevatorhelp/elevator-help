// Admit the provider's original display fragment, not arbitrary HTML. Parse it
// in an inert template and reject (rather than rewrite) unsupported fragments.
const attributes: Record<string, string[]> = {
  div: [], span: [], style: [], a: ["href", "target", "rel"],
  svg: ["viewbox", "width", "height", "xmlns", "fill"],
  g: ["fill", "transform", "clip-path", "fill-rule"],
  path: ["d", "fill", "transform", "fill-rule", "clip-rule"],
  circle: ["cx", "cy", "r", "fill"],
};

// The official Google Search Grounding cookbook shows that a suggestion
// can use Google's opaque redirect rather than a direct Search URL.
export function isGoogleSuggestionLink(value: string) {
  if (value.length > 6000) return false;
  try {
    const link = new URL(value);
    if (link.username || link.password) return false;
    if (link.origin === "https://www.google.com")
      return link.pathname === "/search" && Boolean(link.searchParams.get("q"));
    return link.origin === "https://vertexaisearch.cloud.google.com" &&
      /^\/grounding-api-redirect\/[A-Za-z0-9_-]+={0,2}$/u.test(link.pathname) &&
      !link.search && !link.hash;
  } catch {
    return false;
  }
}

export function googleSuggestionsFragment(markup: string, document: Document) {
  if (!markup || markup.length > 64000) return null;
  const template = document.createElement("template");
  template.innerHTML = markup;
  const nodes = template.content.querySelectorAll("*");
  if (nodes.length > 200) return null;
  let links = 0;
  for (const element of nodes) {
    const tag = element.localName.toLowerCase();
    if (!Object.hasOwn(attributes, tag)) return null;
    if (tag === "circle" && element.namespaceURI !== "http://www.w3.org/2000/svg") return null;
    const allowed = attributes[tag];
    for (const attr of element.attributes) {
      const key = attr.name.toLowerCase();
      if (attr.namespaceURI && !(tag === "svg" && key === "xmlns")) return null;
      if (!["class", "role", "aria-hidden", "aria-label", "dir"].includes(key) &&
          !allowed.includes(key)) return null;
      if ((key === "fill" || key === "clip-path") &&
          !/^(?:#[\da-f]{3,8}|[a-z]+|url\(#[\w-]+\))$/i.test(attr.value)) return null;
    }
    if (tag === "style") {
      const css = element.textContent ?? "";
      if (/[\\<>]/u.test(css) ||
          /(?:url\s*\(|image(?:-set)?\s*\(|(?:src|paint|element|cross-fade)\s*\(|expression\s*\(|@(?!(?:media)\b))/iu.test(css.replace(/\/\*[\s\S]*?\*\//gu, "")))
        return null;
    }
    if (tag === "a") {
      const target = element.getAttribute("target");
      if (target && target !== "_blank" && target !== "_self") return null;
      if (!isGoogleSuggestionLink(element.getAttribute("href") ?? "")) return null;
      links++;
    }
  }
  return links > 0 && links <= 5 ? template.content : null;
}
