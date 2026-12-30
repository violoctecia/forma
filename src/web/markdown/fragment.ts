import { t } from "../language.ts";
import DOMPurify from "dompurify";
import type { Wire } from "../../shared/types.ts";
import { codeBlock } from "./code-block.ts";
import { prepareLink, slug } from "./links.ts";
import { formula } from "./math.ts";
import { mountTable } from "./table-copy.ts";

// Turns a mark of the agent into a link to the quote. Its attributes come from the answer.
export type Citation = (attributes: Wire) => Node | undefined;

// Parse in an inert template. Never mount parser HTML directly. Only text,
// layout tags and the metadata used below are allowed through the boundary.
export function fragment(html: string, citation?: Citation, partial = false) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const part = tpl.content;
  // Use Words' math recognition, but render the source with KaTeX. Do not
  // admit any SVG, foreignObject or style from the message into the page.
  for (const svg of part.querySelectorAll<SVGElement>("svg[role=img][aria-label]")) {
    const node = document.createElement("span");
    node.dataset.formula = svg.style.display === "block" ? "block" : "inline";
    node.textContent = svg.getAttribute("aria-label")!.trim();
    svg.replaceWith(node);
  }
  for (const img of part.querySelectorAll("img")) {
    const link = document.createElement("a");
    link.setAttribute("href", img.getAttribute("src") || "");
    link.textContent = img.alt || t("Image");
    link.dataset.picture = "true";
    img.replaceWith(link);
  }
  const safe = DOMPurify.sanitize(part, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "p",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "strong",
      "em",
      "del",
      "s",
      "b",
      "i",
      "code",
      "pre",
      "blockquote",
      "ul",
      "ol",
      "li",
      "input",
      "a",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "span",
      "div",
      "sup",
      "sub",
    ],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_ATTR: [
      "href",
      "title",
      "start",
      "checked",
      "align",
      "type",
      "disabled",
      "data-meta",
      "data-markdown-incomplete",
      "data-formula",
      "data-picture",
      "data-directive",
      "data-attributes",
      "class",
    ],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|file):|[^a-z]|[a-z+.\d-]+(?:[^a-z+.\d-:]|$))/i,
  })!;
  for (const x of safe.querySelectorAll<HTMLElement>("[class]")) {
    const language = x.matches("pre > code")
      ? x.className.match(/^language-([a-z0-9_.+#-]{1,52})$/i)?.[1]
      : null;
    x.removeAttribute("class");
    if (language) x.dataset.language = language;
  }
  for (const checkbox of safe.querySelectorAll("input")) {
    if (checkbox.type !== "checkbox") {
      checkbox.remove();
      continue;
    }
    checkbox.disabled = true;
    checkbox.closest("li")?.classList.add("md-task");
  }
  for (const node of safe.querySelectorAll<HTMLElement>("[title]")) {
    node.dataset.tip = node.getAttribute("title")!;
    node.removeAttribute("title");
  }
  for (const a of safe.querySelectorAll("a")) prepareLink(a);
  for (const [i, h] of [...safe.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")].entries()) {
    h.dataset.heading = slug(h.textContent) || String(i);
  }
  // Words escapes raw HTML. Restore only bare line breaks in prose.
  const walker = document.createTreeWalker(safe, NodeFilter.SHOW_TEXT);
  const breaks: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (
      /<br\s*\/?>/i.test(text.data) &&
      !text.parentElement?.closest("code,pre,[data-formula],[data-directive]")
    )
      breaks.push(text);
  }
  for (const text of breaks) {
    const lines = text.data.split(/<br\s*\/?>/i);
    const part = document.createDocumentFragment();
    for (const [i, line] of lines.entries()) {
      if (i) part.append(document.createElement("br"));
      part.append(line);
    }
    text.replaceWith(part);
  }
  for (const table of safe.querySelectorAll("table")) mountTable(table);
  for (const node of safe.querySelectorAll<HTMLElement>('[data-directive="codex-annotation"]')) {
    if (!citation || node.closest("pre,code,a")) continue;
    let attrs: Wire;
    try {
      attrs = JSON.parse(node.dataset.attributes || "{}");
    } catch {
      continue;
    }
    const ref = citation(attrs);
    if (ref) node.replaceWith(ref);
    else node.remove();
  }
  for (const pre of safe.querySelectorAll("pre")) {
    const code = pre.querySelector<HTMLElement>(":scope > code");
    if (code) codeBlock(pre, code, partial && pre.hasAttribute("data-markdown-incomplete"));
  }
  for (const math of safe.querySelectorAll<HTMLElement>("[data-formula]")) formula(math);
  return safe;
}
