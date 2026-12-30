import { hintSelection } from "./hint-selection.ts";
import { tooltipView } from "./tooltip-view.ts";
import { captureExit, keepHintOnKey, resetCapture } from "./capture-hover.ts";

const OPEN_DELAY = 340;
const CLOSE_DELAY = 95; // Allow crossing a gap between controls.
const REOPEN_WINDOW = 400;
const panels = new WeakMap<HTMLElement, HTMLElement>();

type Timer = ReturnType<typeof setTimeout>;

// Interactive hints use the same positioning and motion as plain captions,
// but expose a non-modal dialog rather than nesting actions inside a tooltip.
export function attachTipPanel(trigger: HTMLElement, panel: HTMLElement) {
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.ariaExpanded = "false";
  panels.set(trigger, panel);
}

function describe(anchor: HTMLElement, id: string, add: boolean) {
  const ids = new Set((anchor.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
  if (add) ids.add(id);
  else ids.delete(id);
  if (ids.size) anchor.setAttribute("aria-describedby", [...ids].join(" "));
  else anchor.removeAttribute("aria-describedby");
}

// A single delegated controller for all panes, including nodes added by streaming.
export function mountTooltips(node: HTMLElement) {
  const view = tooltipView(node);
  const events = new AbortController();
  const listen = <K extends keyof DocumentEventMap>(
    type: K,
    handler: (event: DocumentEventMap[K]) => void,
    target: Document | Window = document,
  ) =>
    target.addEventListener(type, handler as EventListener, {
      capture: true,
      signal: events.signal,
    });
  let current: HTMLElement | null | undefined, pending: HTMLElement | null | undefined;
  let openTimer: Timer | undefined, closeTimer: Timer | undefined;
  let frame = 0,
    pinned = false;
  const inTip = (target: EventTarget | null) =>
    !!current && target instanceof Node && node.contains(target);
  const selection = hintSelection(node, {
    signal: events.signal,
    start() {
      cancelAnimationFrame(frame);
      cancelOpen();
      hold();
    },
    finish() {
      if (!node.matches(":hover") && !current?.matches(":hover")) leave();
    },
  });
  const readingSelection = () => !!current && selection.held();
  let crossing = false;
  let warmUntil = 0;

  function available(anchor: HTMLElement) {
    return (
      anchor?.isConnected &&
      anchor.dataset.tip &&
      !anchor.matches(".pressed, [hidden]") &&
      !document.body.classList.contains("dragging") &&
      !document.querySelector("dialog[open]") &&
      anchor.getClientRects().length
    );
  }

  // Only watch the active trigger. Token counts and button labels can change
  // without another pointer event, or a pane can disappear during a hover.
  function refresh() {
    if (!current || closeTimer) return;
    if (!available(current)) return clear();
    if (!readingSelection()) view.show(current, panels.get(current));
  }
  const attributes = new MutationObserver(refresh);
  const size = new ResizeObserver(refresh);

  function release() {
    selection.reset();
    crossing = false;
    attributes.disconnect();
    size.disconnect();
    if (panels.has(current!)) {
      current!.ariaExpanded = "false";
      current!.removeAttribute("aria-controls");
      node.setAttribute("role", "tooltip");
      node.removeAttribute("aria-label");
    } else if (current) describe(current, node.id, false);
    pinned = false;
    current = null;
  }

  function cancelOpen() {
    clearTimeout(openTimer);
    pending = null;
  }

  function clear() {
    cancelAnimationFrame(frame);
    cancelOpen();
    hold();
    warmUntil = 0;
    release();
    view.hide(true);
  }

  function leave() {
    cancelOpen();
    if (!current || closeTimer || readingSelection()) return;
    closeTimer = setTimeout(
      () => {
        closeTimer = undefined;
        warmUntil = performance.now() + REOPEN_WINDOW;
        release();
        view.hide(false);
      },
      panels.has(current!) ? 240 : CLOSE_DELAY,
    );
  }

  function open(anchor: HTMLElement, explicit = false) {
    pending = null;
    if (!available(anchor) || (!explicit && !anchor.matches(":hover, :focus-visible")))
      return leave();
    release();
    current = anchor;
    const panel = panels.get(anchor);
    if (panel) {
      node.setAttribute("role", "dialog");
      node.ariaLabel = panel.ariaLabel;
      anchor.setAttribute("aria-controls", node.id);
      anchor.ariaExpanded = "true";
    } else describe(anchor, node.id, true);
    view.show(anchor, panel);
    attributes.observe(anchor, {
      attributeFilter: ["data-tip", "data-tip-lines", "data-key", "hidden"],
    });
    size.observe(anchor);
  }

  function hold() {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  }

  function request(anchor: HTMLElement | null | undefined, keyboard = false) {
    if (!anchor?.dataset.tip) return leave();
    hold();
    if (current === anchor) return refresh();
    if (pending === anchor && !keyboard) return;
    cancelOpen();
    if (keyboard || current || performance.now() < warmUntil) return open(anchor);
    pending = anchor;
    openTimer = setTimeout(() => open(anchor), OPEN_DELAY);
  }

  function hover(event: PointerEvent) {
    if (event.pointerType === "touch" || event.buttons || pinned || readingSelection()) return;
    cancelAnimationFrame(frame);
    crossing = false;
    if (inTip(event.target)) return hold();
    if (current && !current.contains(event.target as Node) && view.inGap(event)) {
      crossing = true;
      return hold();
    }
    // Rows set their label on pointerenter, after pointerover. Resolve the
    // innermost trigger once per frame, not for every SVG path crossed.
    frame = requestAnimationFrame(() =>
      request((event.target as Element).closest?.<HTMLElement>("[data-tip]")),
    );
  }
  listen("pointerover", hover);
  listen("pointermove", (event) => {
    if (!event.metaKey || !event.shiftKey) resetCapture();
    // The gap and the area outside it can share the same underlying element.
    if (crossing && !view.inGap(event)) hover(event);
  });
  listen("pointerout", (event) => {
    if (event.pointerType === "touch" || pinned) return;
    cancelAnimationFrame(frame);
    crossing = false;
    if (captureExit(event)) {
      cancelOpen();
      crossing = !!current;
      return hold();
    }
    if (inTip(event.relatedTarget)) return hold();
    if (!(
      event.relatedTarget instanceof Node && (current || pending)?.contains(event.relatedTarget)
    ))
      leave();
  });
  listen("focusin", (event) => {
    if (inTip(event.target)) return hold();
    if (pinned && !current!.contains(event.target as Node)) clear();
    if (!(event.target as Element).matches(":focus-visible")) return;
    cancelAnimationFrame(frame);
    request((event.target as Element).closest<HTMLElement>("[data-tip]"), true);
  });
  listen("focusout", (event) => {
    if ((pinned && !event.relatedTarget) || captureExit(event)) return hold();
    if (inTip(event.relatedTarget)) return hold();
    if (readingSelection()) return hold();
    if (inTip(event.target) && !current!.contains(event.relatedTarget as Node | null))
      return clear();
    if ((current || pending)?.contains(event.target as Node)) leave();
  });
  listen("keydown", (event) => {
    if (keepHintOnKey(event)) return;
    // The browser reads the selected DOM after keydown.
    if ((event.metaKey || event.ctrlKey) && event.code === "KeyC" && readingSelection()) return;
    if (panels.has(current!)) {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (inTip(event.target)) current!.focus({ preventScroll: true });
        return clear();
      }
      if (inTip(event.target)) {
        if (event.key === "Tab") {
          current!.focus({ preventScroll: true });
          if (event.shiftKey) event.preventDefault();
          clear();
        }
        return;
      }
      if (event.target === current && event.key === "Tab" && !event.shiftKey) {
        const action = node.querySelector<HTMLButtonElement>("button:enabled");
        if (action) {
          event.preventDefault();
          pinned = true;
          action.focus({ preventScroll: true });
          return;
        }
      }
    }
    if (event.key !== "Tab" && !event.key.startsWith("Arrow")) clear();
  });
  listen("scroll", (event) => {
    const anchor = current || pending;
    if (anchor && (event.target as Node).contains?.(anchor)) clear();
  });
  listen("beforetoggle", (event) => {
    if (event.newState === "open") clear();
  });
  listen("pointerdown", (e) => {
    resetCapture();
    if (
      !inTip(e.target) &&
      !panels.has((e.target as Element).closest?.("[data-tip]") as HTMLElement)
    )
      clear();
  });
  listen("click", (e) => {
    const anchor = (e.target as Element).closest?.("[data-tip]") as HTMLElement;
    if (!panels.has(anchor)) return;
    if (current === anchor && pinned) return clear();
    cancelAnimationFrame(frame);
    cancelOpen();
    hold();
    if (current !== anchor) open(anchor, true);
    if (current !== anchor) return;
    pinned = true;
    if (!e.detail)
      node.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
  });
  listen("dragstart", clear);
  listen(
    "blur",
    (event) => {
      if (event.target !== window) return;
      if (!pinned && !captureExit(event)) return clear();
      cancelAnimationFrame(frame);
      cancelOpen();
      hold();
    },
    window,
  );
  listen("visibilitychange", () => {
    resetCapture();
    if (document.hidden) clear();
  });
  listen("resize", clear, window);
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      events.abort();
      clear();
    });
  return clear;
}
