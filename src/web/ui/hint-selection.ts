interface Options {
  start?: () => void;
  finish?: () => void;
  signal?: AbortSignal;
}

// Only listen on document while a drag is in progress. A selection can then
// keep the hint open for copying without interfering with its action buttons.
export function hintSelection(root: HTMLElement, { start, finish, signal }: Options = {}) {
  let drag: AbortController | null | undefined;
  function held() {
    const s = window.getSelection();
    return !!drag || !!(s && !s.isCollapsed && root.contains(s.anchorNode));
  }
  function reset() {
    drag?.abort();
    drag = null;
  }
  function begin(e: PointerEvent) {
    if (e.button !== 0 || (e.target as Element).closest("button, a, input, textarea")) return;
    reset();
    drag = new AbortController();
    const options = { capture: true, signal: drag.signal };
    start?.();
    let y = e.clientY;
    // Fixed and top-layer elements can be far away from the content under
    // the pointer in DOM order. Keep the selection inside the hint.
    function limit() {
      const s = window.getSelection();
      if (!s || !root.contains(s.anchorNode) || root.contains(s.focusNode)) return;
      const body = root.querySelector(".tip-body:not([aria-hidden]), .context-values") || root;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      let first: Text | undefined, last: Text | undefined;
      while (walker.nextNode()) {
        const text = walker.currentNode as Text;
        if (!text.length || text.parentElement!.closest("button, [aria-hidden=true], svg"))
          continue;
        first ??= text;
        last = text;
      }
      if (!first) return;
      if (y < body.getBoundingClientRect().top) s.extend(first, 0);
      else s.extend(last!, last!.length);
    }
    function end() {
      limit();
      reset();
      finish?.();
    }
    document.addEventListener(
      "pointermove",
      (event) => {
        y = event.clientY;
      },
      options,
    );
    document.addEventListener("selectionchange", limit, options);
    document.addEventListener("pointerup", end, options);
    document.addEventListener("pointercancel", end, options);
    window.addEventListener("blur", reset, { signal: drag.signal });
  }
  root.addEventListener("pointerdown", begin, { capture: true, signal });
  root.addEventListener("beforetoggle", reset, { signal });
  signal?.addEventListener("abort", reset);
  return { held, reset };
}
