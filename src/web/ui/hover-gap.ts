import { hintSelection } from "./hint-selection.ts";
import { captureExit } from "./capture-hover.ts";

export type Side = "top" | "right" | "bottom";
// Leaving the window sends a blur, which has no pointer.
type Exit = PointerEvent | (FocusEvent & { pointerType?: undefined });

// Project the pointer onto the space between the two facing edges. A narrow
// button and a wide popup form a trapezoid. No invisible element covers the UI.
export function inHoverGap(
  { clientX, clientY }: { clientX: number; clientY: number },
  anchor: DOMRect,
  popup: DOMRect,
  side: Side,
) {
  const right = side === "right";
  const start = right ? anchor.right : side === "top" ? anchor.top : anchor.bottom;
  const end = right ? popup.left : side === "top" ? popup.bottom : popup.top;
  if (side === "top" ? end >= start : end <= start) return false;
  const t = ((right ? clientX : clientY) - start) / (end - start);
  if (t < 0 || t > 1) return false;

  const across = right ? clientY : clientX;
  const min = right ? "top" : "left";
  const max = right ? "bottom" : "right";
  const edge = (key: "top" | "right" | "bottom" | "left") =>
    anchor[key] + t * (popup[key] - anchor[key]);
  return across >= edge(min) - 1 && across <= edge(max) + 1;
}

interface HoverOptions {
  show: () => void;
  hide: () => void;
  pinned: () => boolean | undefined;
  openDelay: number;
  closeDelay: number;
}

// Usage and the task list open above or beside their buttons. Only track movement while
// crossing the gap, which can span the full height of a multiline composer.
export function hoverPopover(
  button: HTMLElement,
  popup: HTMLElement,
  { show, hide, pinned, openDelay, closeDelay }: HoverOptions,
) {
  let timer: ReturnType<typeof setTimeout> | undefined,
    tracking: AbortController | null | undefined;
  const selection = hintSelection(popup, {
    start: cancel,
    finish() {
      if (!popup.matches(":hover") && !button.matches(":hover")) leave();
    },
  });
  function cancel() {
    clearTimeout(timer);
    tracking?.abort();
    tracking = null;
  }
  function leave() {
    cancel();
    if (!pinned() && !selection.held() && popup.matches(":popover-open"))
      timer = setTimeout(() => {
        if (!selection.held()) hide();
      }, closeDelay);
  }
  function exit(event: Exit) {
    cancel();
    if (pinned() || selection.held() || !popup.matches(":popover-open")) return;
    const next = event.type === "pointermove" ? event.target : event.relatedTarget;
    if (!next && captureExit(event)) {
      // The system owns the pointer until capture finishes. Re-check where
      // it returns, even when Chrome doesn't send a second pointerleave.
      tracking = new AbortController();
      document.addEventListener("pointermove", exit, {
        capture: true,
        once: true,
        signal: tracking.signal,
      });
      return;
    }
    if (!next || event.pointerType !== "mouse") return leave();
    if (button.contains(next as Node) || popup.contains(next as Node)) return;
    const anchor = button.getBoundingClientRect();
    const box = popup.getBoundingClientRect();
    const side = box.left >= anchor.right ? "right" : "top";
    if (!inHoverGap(event, anchor, box, side)) return leave();

    tracking = new AbortController();
    const options = { capture: true, signal: tracking.signal };
    document.addEventListener(
      "pointermove",
      (e) => {
        if (!inHoverGap(e, anchor, box, side)) leave();
      },
      options,
    );
    document.addEventListener(
      "pointerout",
      (e) => {
        if (!e.relatedTarget) exit(e);
      },
      options,
    );
    window.addEventListener(
      "blur",
      (e) => {
        if (e.target === window) exit(e);
      },
      options,
    );
  }
  button.onpointerenter = (event) => {
    cancel();
    if (event.pointerType === "mouse" && !popup.matches(":popover-open"))
      timer = setTimeout(show, openDelay);
  };
  popup.onpointerenter = cancel;
  button.onpointerleave = popup.onpointerleave = exit;
  return cancel;
}
