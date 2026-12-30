import { t } from "../language.ts";
import { Reply } from "../ui/icons.ts";
import { btn, clearTip, feedViewport } from "../ui/ui.ts";
import { capture, locate } from "./annotations.ts";
import type { Reference } from "../../shared/types.ts";

// Keep the prose of one answer, even when a selection spans a chart or gallery.
function passage(feed: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  if (!feed.contains(node)) return;
  const parent = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node) as Element;
  let answer = parent.closest<HTMLElement>(".answer:not(.receipt,.streaming)");
  // Triple click and drag-to-margin can put an endpoint on the feed itself.
  if (!answer && parent === feed) {
    for (const block of feed.querySelectorAll(":scope > .answer > .text, :scope > .user")) {
      if (!range.intersectsNode(block)) continue;
      const part = range.cloneRange();
      if (!block.contains(part.startContainer)) part.setStart(block, 0);
      if (!block.contains(part.endContainer)) part.setEnd(block, block.childNodes.length);
      if (!part.toString().trim()) continue;
      const owner = block.closest<HTMLElement>(".answer:not(.receipt,.streaming)");
      if (!owner || (answer && answer !== owner)) return;
      answer = owner;
    }
  }
  if (!answer) return;
  const ranges: Range[] = [];
  for (const text of answer.querySelectorAll(":scope > .text")) {
    if (!range.intersectsNode(text)) continue;
    const part = range.cloneRange();
    if (!text.contains(part.startContainer)) part.setStart(text, 0);
    if (!text.contains(part.endContainer)) part.setEnd(text, text.childNodes.length);
    if (part.toString().trim()) ranges.push(part);
  }
  if (ranges.length) return ranges;
}

// Re-anchor a quote by native message and offsets if sync replaces its DOM.
export function preserveSelection(feed: HTMLElement) {
  const parts = passage(feed);
  if (!parts) return;
  const first = parts[0].startContainer;
  const ref = capture(parts);
  if (!ref) return;
  return () => {
    if (first.isConnected) return;
    const matches = locate(feed, ref)?.ranges;
    if (!matches) return;
    const a = matches[0],
      b = matches.at(-1)!;
    window
      .getSelection()
      ?.setBaseAndExtent(a.startContainer, a.startOffset, b.endContainer, b.endOffset);
  };
}

export function mountQuoteAction(
  root: HTMLElement,
  feed: HTMLElement,
  edit: (ref: Reference, anchor: DOMRect) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const button = btn(Reply, t("Reply"), choose, "selection-reply");
  button.append(t("Reply"));
  delete button.dataset.tip;
  let selecting = false;
  let ranges: Range[] | null | undefined;

  function hide() {
    if (!ranges) return;
    ranges = null;
    button.remove();
  }
  function reposition() {
    if (!ranges) return;
    const view = feedViewport(feed);
    const rects = ranges
      .flatMap((r) => Array.from(r.getClientRects()))
      .filter((r) => {
        return r.width && r.height && r.bottom > view.top - 12 && r.top < view.bottom;
      });
    // A scroll can bring the selection back into view.
    if (!rects.length) {
      if (button.contains(document.activeElement)) button.blur();
      return button.remove();
    }
    if (!button.isConnected) root.append(button);
    const pane = root.getBoundingClientRect();
    const gap = 7;
    const w = button.offsetWidth,
      h = button.offsetHeight;
    const above =
      rects[0].top - view.top >= h + gap || view.bottom - rects.at(-1)!.bottom < h + gap;
    const edge = above ? rects[0] : rects.at(-1)!;
    // Bold and inline links split a single line into several rectangles.
    const middle = edge.top + edge.height / 2;
    const line = rects.filter((r) => r.top < middle && r.bottom > middle);
    const left = Math.min(...line.map((r) => r.left));
    const right = Math.max(...line.map((r) => r.right));
    const x = (left + right - w) / 2 - pane.left;
    const y = (above ? edge.top - h - gap : edge.bottom + gap) - pane.top;
    button.style.left = Math.round(Math.max(gap, Math.min(x, pane.width - w - gap))) + "px";
    button.style.top =
      Math.round(
        Math.max(view.top - pane.top - 12, Math.min(y, view.bottom - pane.top - h - gap)),
      ) + "px";
  }
  function update() {
    if (selecting) return;
    const next = passage(feed);
    if (!next) {
      // WebKit drops the selection when the button takes the focus. The quote is kept here.
      if (!button.contains(document.activeElement)) hide();
      return;
    }
    ranges = next;
    reposition();
  }
  // Keep the native selection intact until we have captured its coordinates.
  button.onpointerdown = (event) => event.preventDefault();
  function choose() {
    if (!ranges) return;
    const ref = capture(ranges);
    const anchor = ranges[0].getBoundingClientRect();
    clearTip();
    hide();
    window.getSelection()?.removeAllRanges();
    if (ref) edit(ref, anchor);
  }
  document.addEventListener(
    "pointerdown",
    (e) => {
      const target = e.target as Element;
      if (button.contains(target)) return;
      selecting = e.button === 0 && feed.contains(target) && !target.closest("button");
      // Non-selectable controls (such as the theme switch) can leave a stale
      // highlight that Chrome tries to drag on the next selection.
      if (ranges && !selecting && e.button === 0) {
        window.getSelection()?.removeAllRanges();
      }
      hide();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "pointerup",
    () => {
      if (!selecting) return;
      selecting = false;
      update();
    },
    { capture: true, signal },
  );
  function cancel() {
    selecting = false;
    hide();
  }
  document.addEventListener("pointercancel", cancel, { signal });
  document.addEventListener("dragstart", cancel, { signal });
  document.addEventListener("selectionchange", update, { signal });
  document.addEventListener(
    "keydown",
    (e) => {
      if (!button.isConnected || e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        hide();
        window.getSelection()?.removeAllRanges();
      } else if (
        e.key === "Tab" &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !button.contains(document.activeElement)
      ) {
        e.preventDefault();
        button.focus({ preventScroll: true });
      }
    },
    { signal },
  );
  // Browsers have no such property, so this never runs.
  (button as HTMLElement & { onfocusout?: (e: FocusEvent) => void }).onfocusout = (e) => {
    if (e.relatedTarget && !button.contains(e.relatedTarget as Node)) hide();
  };
  feed.addEventListener("scroll", reposition, { capture: true, signal });
  document.addEventListener(
    "mouseup",
    () => {
      if (!selecting) return;
      selecting = false;
      update();
    },
    { signal },
  );
  window.addEventListener("focus", update, { signal });
  window.addEventListener("blur", cancel, { signal });
  return {
    reposition,
    dispose() {
      controller.abort();
      hide();
    },
  };
}
