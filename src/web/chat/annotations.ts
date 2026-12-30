import { t } from "../language.ts";
import { markdown } from "../markdown/markdown.ts";
import { el, note, btn, feedViewport } from "../ui/ui.ts";
import { Check, MessageSquare, X } from "../ui/icons.ts";
import type { QuoteOffsets, QuoteSource, Reference } from "../../shared/types.ts";

// A piece of the answer's text: where it starts in the visible text, in the
// raw DOM text, and how much toolbar text came before it.
interface Run {
  node: Text;
  start: number;
  raw: number;
  controls: number;
}
type Body = ReturnType<typeof body>;
type AddReference = (ref: Reference, focus?: boolean) => void;

// Project DOM positions into answer text. Toolbar labels and the duplicate
// visual layer of a formula are not part of a user's selection.
function body(answer: HTMLElement) {
  let text = "",
    raw = 0,
    controls = 0;
  const runs: Run[] = [],
    blocks: { node: Element; raw: number }[] = [];
  for (const node of answer.querySelectorAll(":scope > .text")) {
    if (blocks.length) {
      const gap = text.endsWith("\n") ? "\n" : "\n\n";
      text += gap;
      raw += gap.length;
    }
    blocks.push({ node, raw });
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const part = walker.currentNode as Text;
      if (!part.length) continue;
      const parent = part.parentElement!;
      if (parent.closest("[data-md-controls]")) controls += part.length;
      else if (!parent.closest("[data-md-skip]")) {
        runs.push({ node: part, start: text.length, raw, controls });
        text += part.data;
      }
      raw += part.length;
    }
  }
  function toText(container: Node, pos: number) {
    const b = blocks.find((b) => b.node.contains(container))!;
    const prefix = new Range();
    prefix.selectNodeContents(b.node);
    prefix.setEnd(container, pos);
    const at = b.raw + prefix.toString().length;
    const seg = runs.find((r) => r.raw + r.node.length > at);
    return seg ? seg.start + Math.max(0, at - seg.raw) : text.length;
  }
  // Codex includes contentOffsets even when all code controls follow the quote.
  const hasControls = answer.querySelector("[data-md-controls]") !== null;
  return { text, runs, toText, hasControls };
}

const fold = (s: string) => s.replace(/\s+/g, " ");

// Local only. Limit each side to 32 UTF-16 units without splitting an emoji.
function surroundings(text: string, start: number, end: number) {
  return {
    prefix: fold(text.slice(0, start))
      .slice(-32)
      .replace(/^[\uDC00-\uDFFF]/, ""),
    suffix: fold(text.slice(end))
      .slice(0, 32)
      .replace(/[\uD800-\uDBFF]$/, ""),
  };
}

export function capture(ranges: Range[]): Reference | undefined {
  const first = ranges[0],
    last = ranges.at(-1)!;
  const answer = first.startContainer.parentElement!.closest<HTMLElement>(".answer")!;
  const { text, runs, toText, hasControls } = body(answer);
  const start = toText(first.startContainer, first.startOffset);
  const end = toText(last.endContainer, last.endOffset);
  const slice = text.slice(start, end);
  if (!slice.trim()) return;
  const begin = start + slice.length - slice.trimStart().length,
    finish = begin + slice.trim().length;
  const left = runs.find((r) => r.start + r.node.length > begin)!;
  const right = runs.findLast((r) => r.start < finish)!;
  const startOffset = left.raw + begin - left.start,
    endOffset = right.raw + finish - right.start;
  const { messageId, turnId } = answer.dataset;
  return {
    kind: "quote",
    id: crypto.randomUUID(),
    text: slice.trim(),
    annotation: "",
    ...surroundings(text, begin, finish),
    source: {
      ...(hasControls
        ? {
            contentOffsets: {
              startOffset: startOffset - left.controls,
              endOffset: endOffset - right.controls,
            },
          }
        : {}),
      bodyOffsets: { startOffset: begin, endOffset: finish },
      messageId,
      turnId,
      startOffset,
      endOffset,
    },
  };
}
export function sameQuote(a: Reference, b: Reference) {
  if (!a.source || !b.source) return a.id === b.id;
  return (["messageId", "turnId", "startOffset", "endOffset"] as const).every(
    (k) =>
      ((a.source!.bodyOffsets as QuoteSource | undefined)?.[k] ?? a.source![k]) ===
      ((b.source!.bodyOffsets as QuoteSource | undefined)?.[k] ?? b.source![k]),
  );
}

// Older drafts can have just content or raw DOM coordinates. Project both
// endpoints independently because a quote may span a whole code toolbar.
function savedPosition({ text, runs }: Body, { source, text: quote }: Reference) {
  function project(offset: number, content: boolean) {
    for (const run of runs) {
      const at = run.raw - (content ? run.controls : 0);
      if (offset <= at + run.node.length) return run.start + Math.max(0, offset - at);
    }
    return text.length;
  }
  for (const offsets of [source!.bodyOffsets, source!.contentOffsets, source]) {
    if (!offsets) continue;
    let { startOffset: start, endOffset: end } = offsets as Required<QuoteOffsets>;
    if (offsets !== source!.bodyOffsets) {
      const content = offsets === source!.contentOffsets;
      start = project(start, content);
      end = project(end, content);
    }
    if (text.slice(start, end) === quote) return { start, end };
  }
}

function findExcerpt(documentText: Body, ref: Reference) {
  const { text } = documentText;
  const saved = savedPosition(documentText, ref);
  const hasContext = ref.prefix != null && ref.suffix != null;
  if (saved && !hasContext) return saved;
  const folded = fold(text);
  const quote = fold(ref.text!);
  if (!quote.trim()) return;
  // Even a matching old offset could now point at a different occurrence.
  let count = 0,
    only: number | undefined,
    match: number | undefined;
  for (let i = folded.indexOf(quote); i >= 0; i = folded.indexOf(quote, i + 1)) {
    count++;
    only = i;
    if (
      hasContext &&
      folded.endsWith(ref.prefix!, i) &&
      folded.startsWith(ref.suffix!, i + quote.length)
    ) {
      if (match !== undefined) return;
      match = i;
    }
  }
  if (count === 1 && saved) return saved;
  if (match === undefined && count !== 1) return;
  let start = (match ?? only)!;
  let end = start + quote.length;
  // Expand the folded offsets back into the text nodes used for highlighting.
  for (const gap of text.matchAll(/\s{2,}/g)) {
    if (gap.index >= end) break;
    const extra = gap[0].length - 1;
    if (gap.index < start) start += extra;
    end += extra;
  }
  return { start, end };
}

export function locate(feed: HTMLElement, ref: Reference) {
  if (!ref.source || !ref.text) return;
  const { messageId, turnId } = ref.source;
  const answer = Array.from(feed.querySelectorAll<HTMLElement>(".answer")).find(
    (a) => a.dataset.messageId === messageId && a.dataset.turnId === turnId,
  );
  if (!answer) return;
  const documentText = body(answer);
  const position = findExcerpt(documentText, ref);
  if (!position) return;
  const { start, end } = position;
  const ranges: Range[] = [];
  for (const { node, start: at } of documentText.runs) {
    if (at >= end) break;
    if (at + node.length <= start) continue;
    const r = new Range();
    r.setStart(node, Math.max(0, start - at));
    r.setEnd(node, Math.min(node.length, end - at));
    ranges.push(r);
  }
  if (ranges.length) return { answer, ranges };
}
export function quoteTitle(ref: Reference) {
  const text = (ref.text ?? ref.label)!;
  return ref.annotation ? t("“{text}”", { text }) + "\n" + ref.annotation : text;
}

// The chats on the page share a colour. The function it returns takes back only these ranges.
export function highlight(name: string, ranges: Range[]) {
  if (!CSS.highlights) return () => {};
  if (!CSS.highlights.has(name)) CSS.highlights.set(name, new Highlight());
  const group = CSS.highlights.get(name)!;
  ranges.forEach((r) => group.add(r));
  return () => ranges.forEach((r) => group.delete(r));
}

// Bring a passage into view, also in a wide table or a long line of code.
export function reveal(feed: HTMLElement, range: Range, smooth = false, covered = 0) {
  const source = range.startContainer.parentElement!;
  source
    .closest("pre[hidden]")
    ?.closest(".md-block")
    ?.querySelector<HTMLElement>(".md-switch")
    ?.click();
  const scroll = source.closest(".md-table,pre");
  if (scroll) {
    const area = scroll.getBoundingClientRect(),
      mark = range.getBoundingClientRect();
    if (mark.left < area.left || mark.right > area.right)
      scroll.scrollLeft += mark.left - area.left - 12;
  }
  const rect = range.getClientRects()[0] || range.getBoundingClientRect();
  const view = feedViewport(feed);
  if (rect.top < view.top + covered + 12 || rect.bottom > view.bottom - 12)
    feed.scrollBy({
      top: rect.top - view.top - view.height / 3,
      behavior:
        smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
    });
}

interface Marker {
  answer: HTMLElement;
  badge: HTMLButtonElement;
  range: Range;
  clear: () => void;
}
export function annotationView(
  root: HTMLElement,
  feed: HTMLElement,
  composer: HTMLTextAreaElement,
  add: AddReference,
) {
  let clearFocus: (() => void) | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    closeEditor: (() => void) | null | undefined;
  const markers: Marker[] = [];
  function focus(ref: Reference) {
    clearTimeout(timer);
    clearFocus?.();
    const found = locate(feed, ref);
    if (!found) return note(t("Could not find the original passage"), false);
    reveal(feed, found.ranges[0], true);
    clearFocus = highlight("forma-focus", found.ranges);
    timer = setTimeout(clearFocus, 2200);
  }
  function clearMarkers() {
    for (const m of markers) {
      m.badge.remove();
      m.clear();
    }
    markers.length = 0;
  }
  function reposition() {
    const lanes = new Map<HTMLElement, number>();
    for (const { badge, answer, range } of markers) {
      const top = Math.round(
        range.getBoundingClientRect().top - answer.getBoundingClientRect().top,
      );
      const y = Math.max(top, lanes.get(answer) ?? 0);
      badge.style.top = y + "px";
      lanes.set(answer, y + 19);
    }
  }
  function mark(refs: Reference[]) {
    clearMarkers();
    refs.forEach((ref) => {
      const found = locate(feed, ref);
      if (!found) return;
      const { answer, ranges } = found;
      const badge = btn(
        MessageSquare,
        t("Comment on quote · {quote}", { quote: quoteTitle(ref) }),
        () => edit(ref, badge.getBoundingClientRect()),
        "annotation-pin",
      );
      badge.setAttribute("aria-haspopup", "dialog");
      badge.dataset.tip = quoteTitle(ref);
      answer.append(badge);
      markers.push({
        answer,
        badge,
        range: ranges[0],
        clear: highlight("forma-selection", ranges),
      });
    });
    markers.sort(
      (a, b) => a.range.getBoundingClientRect().top - b.range.getBoundingClientRect().top,
    );
    reposition();
  }
  function edit(ref: Reference, anchor: DOMRect) {
    closeEditor?.();
    const box = el("annotation-editor");
    // Resolve both new and saved selections against the current layout. Keep
    // the clicked card as a fallback if its original message is unavailable.
    const ranges = locate(feed, ref)?.ranges || [];
    if (ranges.length) {
      reveal(feed, ranges[0]);
      const first = ranges[0].getClientRects()[0];
      if (first?.height) anchor = first;
    }
    const clearEditing = highlight("forma-editing", ranges);
    box.setAttribute("role", "dialog");
    box.ariaLabel = t("Comment on selection");
    const excerpt = el("annotation-excerpt");
    excerpt.textContent = (ref.text ?? ref.label)!;
    const field = el("", "", "textarea");
    field.placeholder = t("Add a comment…");
    field.ariaLabel = t("Comment on quote");
    field.value = ref.annotation || "";
    field.rows = 2;
    function close() {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("click", outside, true);
      composer.removeEventListener("focus", toComposer);
      clearEditing();
      box.remove();
      closeEditor = null;
    }
    closeEditor = close;
    function toComposer() {
      commit(false);
    }
    function outside(e: Event) {
      const target = e.target as Element;
      if (box.contains(target)) return;
      // Saving rebuilds the draft cards. Wait until the click is dispatched
      // so changing one quote cannot swallow a click on the next one.
      if (e.type === "pointerdown" && target.closest(".tokens .quote, .annotation-pin")) return;
      // The form also forwards clicks on its padding and bar to the textarea.
      if (
        root.contains(target) &&
        target.matches(".form, .form > textarea, .form > .bar, .send, .send *")
      )
        return toComposer();
      const annotation = field.value.trim();
      close();
      if (annotation && annotation !== ref.annotation) add({ ...ref, annotation }, false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("click", outside, true);
    composer.addEventListener("focus", toComposer);
    function commit(focus = true) {
      const annotation = field.value.trim();
      close();
      add({ ...ref, annotation }, focus);
    }
    const cancel = btn(X, t("Cancel comment"), close);
    const confirm = btn(Check, t("Done"), () => commit(), "comment-confirm", "↵");
    const bar = el("annotation-controls");
    bar.append(field, confirm);
    box.append(excerpt, cancel, bar);
    root.append(box);
    const pane = root.getBoundingClientRect();
    const view = feedViewport(feed);
    const x = anchor.left + anchor.width / 2 - pane.left - box.offsetWidth / 2;
    const above = anchor.top - pane.top - box.offsetHeight - 9;
    const below = anchor.bottom - pane.top + 9;
    box.style.left = Math.max(6, Math.min(x, pane.width - box.offsetWidth - 6)) + "px";
    box.style.top =
      Math.max(
        6,
        Math.min(
          above >= view.top - pane.top + 4 || below + box.offsetHeight > view.bottom - pane.top
            ? above
            : below,
          pane.height - box.offsetHeight - 6,
        ),
      ) + "px";
    box.onkeydown = (e) => {
      if (e.isComposing) return;
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (e.target === field && !e.shiftKey && (e.key === "Enter" || e.key === "Tab")) {
        e.preventDefault();
        commit();
      }
    };
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }
  function dispose() {
    closeEditor?.();
    clearTimeout(timer);
    clearFocus?.();
    clearMarkers();
  }
  return { focus, edit, mark, reposition, dispose };
}

// Only resolve markers against the annotations sent with this particular turn.
export function answerText(
  node: HTMLElement,
  value: string,
  refs: Reference[] | undefined,
  focus: (ref: Reference) => void,
  pending = false,
) {
  const quotes = refs?.filter((r) => r.kind === "quote") || [];
  function citation({ id, index }: { id?: string; index?: string }) {
    const i = id ? quotes.findIndex((ref) => ref.id === id) : Number(index) - 1;
    const ref = quotes[i];
    if (!ref) return;
    const link = btn(
      null,
      t("Quote {number}", { number: i + 1 }),
      () => focus(ref),
      "annotation-link",
    );
    link.dataset.number = String(i + 1);
    link.dataset.tip = quoteTitle(ref);
    return link;
  }
  markdown(node, value, { pending, citation });
}

// Preserve examples in Markdown code while omitting UI directives on copy.
export function plainAnswer(s: string) {
  return s.replace(
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)|[ \t]*:codex-annotation\{[^}\n]*\}/g,
    (m, code?: string) => code || "",
  );
}
