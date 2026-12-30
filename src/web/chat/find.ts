import { t } from "../language.ts";
import { ChevronDown, ChevronUp, X } from "../ui/icons.ts";
import { btn, el, feedViewport } from "../ui/ui.ts";
import { highlight, reveal } from "./annotations.ts";
import type { FeedScroll } from "./feed-scroll.ts";

// Text that reads as one line, with the nodes that hold it. A phrase can cross
// bold words and links, but not paragraphs or table cells.
interface Run {
  text: string;
  nodes: { node: Text; start: number }[];
}
const blocks =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DETAILS|DIV|DL|DD|DT|FIGURE|FORM|H[1-6]|HR|LI|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TH|THEAD|TR|UL)$/;
const skipped =
  "svg, button, textarea, [hidden], [data-md-controls], .katex-mathml, .welcome, .answer-meta";

// Every replacement keeps the length, so a place in the text is a place in the page.
// The two codes are Russian yo and ye, which people type one for the other.
export function plain(text: string) {
  const lower = text.toLowerCase();
  return (lower.length === text.length ? lower : text)
    .replaceAll("\u0451", "\u0435")
    .replace(/\s/g, " ");
}
export function places(text: string, wanted: string) {
  const found: number[] = [];
  if (wanted)
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length))
      found.push(at);
  return found;
}

function read(feed: HTMLElement) {
  const runs: Run[] = [];
  let run: Run = { text: "", nodes: [] };
  const end = () => {
    if (run.nodes.length) runs.push(run);
    run = { text: "", nodes: [] };
  };
  const visit = (parent: Node) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node instanceof Text) {
        run.nodes.push({ node, start: run.text.length });
        run.text += plain(node.data);
      } else if (node instanceof Element && !node.matches(skipped)) {
        const block = blocks.test(node.tagName);
        if (block) end();
        // The steps of a closed answer are in the page, but nobody sees them.
        if (node.checkVisibility()) visit(node);
        if (block) end();
      }
    }
  };
  visit(feed);
  end();
  return runs;
}
function rangeOf({ nodes }: Run, from: number, to: number) {
  const range = new Range();
  const first = nodes.findLast((x) => x.start <= from)!,
    last = nodes.findLast((x) => x.start < to)!;
  range.setStart(first.node, from - first.start);
  range.setEnd(last.node, to - last.start);
  return range;
}

export type FindBar = ReturnType<typeof findBar>;
// The search of one chat. It opens over the top of the chat and marks every match.
export function findBar(root: HTMLElement, feed: HTMLElement, scroll: FeedScroll) {
  let bar: HTMLElement | undefined,
    before: Element | null = null,
    runs: Run[] | undefined,
    matches: Range[] = [],
    current = 0,
    later: ReturnType<typeof setTimeout> | undefined;
  let clearAll = () => {},
    clearCurrent = () => {};
  const input = el("", "", "input"),
    count = el("find-count", "", "span");
  input.type = "search";
  input.maxLength = 200;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = input.ariaLabel = t("Find in this chat");
  count.setAttribute("role", "status");
  const previous = btn(ChevronUp, t("Previous match"), () => step(-1), "", "⇧ ⌘ G"),
    next = btn(ChevronDown, t("Next match"), () => step(1), "", "⌘ G");

  // An answer that is being written adds matches while the search is open.
  const changes = new MutationObserver(() => {
    runs = undefined;
    later ??= setTimeout(() => {
      later = undefined;
      search();
    }, 200);
  });

  function search() {
    const old = matches[current];
    clearAll();
    runs ??= read(feed);
    const wanted = plain(input.value);
    matches = wanted.trim()
      ? runs.flatMap((run) =>
          places(run.text, wanted).map((at) => rangeOf(run, at, at + wanted.length)),
        )
      : [];
    clearAll = highlight("forma-find", matches);
    // Stay on the same words when matches appear or go away above them.
    const same = matches.findIndex(
      (x) => x.startContainer === old?.startContainer && x.startOffset === old.startOffset,
    );
    current = same < 0 ? Math.max(0, Math.min(current, matches.length - 1)) : same;
    mark();
  }
  function mark() {
    clearCurrent();
    clearCurrent = highlight("forma-find-current", matches.slice(current, current + 1));
    count.textContent = !input.value.trim()
      ? ""
      : matches.length
        ? t("{current} of {total}", { current: current + 1, total: matches.length })
        : t("No matches");
    previous.disabled = next.disabled = !matches.length;
  }
  function go() {
    mark();
    const range = matches[current];
    if (!range) return;
    scroll.pinned = false;
    reveal(feed, range, false, bar!.offsetHeight);
    // Messages far away get their real height only when they come into view.
    requestAnimationFrame(() => {
      if (bar && matches[current] === range) reveal(feed, range, false, bar!.offsetHeight);
    });
  }
  function step(by: number) {
    if (!matches.length) return;
    current = (current + by + matches.length) % matches.length;
    go();
  }
  function type() {
    search();
    // Start from what is on the screen. Below the last match, the nearest one is above.
    const { top } = feedViewport(feed),
      seen = matches.findIndex((x) => x.getBoundingClientRect().bottom > top);
    current = seen < 0 ? Math.max(0, matches.length - 1) : seen;
    go();
  }
  function close(focus = true) {
    if (!bar) return;
    clearTimeout(later);
    later = undefined;
    changes.disconnect();
    clearAll();
    clearCurrent();
    bar.remove();
    bar = undefined;
    runs = undefined;
    matches = [];
    if (focus && before instanceof HTMLElement && before.isConnected)
      before.focus({ preventScroll: true });
  }
  function open() {
    const selection = getSelection()!,
      chosen = selection.toString().trim();
    if (!bar) {
      before = document.activeElement;
      bar = el("find-bar");
      bar.setAttribute("role", "search");
      bar.append(
        input,
        count,
        previous,
        next,
        btn(X, t("Close search"), () => close(), "", "Esc"),
      );
      root.append(bar);
      changes.observe(feed, {
        childList: true,
        subtree: true,
        characterData: true,
        attributeFilter: ["open", "hidden"],
      });
    }
    if (chosen && chosen.length <= 200 && !/\n/.test(chosen) && feed.contains(selection.anchorNode))
      input.value = chosen;
    input.focus({ preventScroll: true });
    input.select();
    type();
  }
  input.oninput = type;
  input.onkeydown = (e) => {
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") close();
    else step(e.shiftKey ? -1 : 1);
  };
  return {
    open,
    step: (by: number) => (bar ? step(by) : open()),
    dispose: () => close(false),
  };
}
