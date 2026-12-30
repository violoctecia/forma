import { t, tn } from "../language.ts";
import type { Store } from "../types.ts";

// Compact rail: keep every project accessible at 50px.
// During a drag the 130px threshold can be crossed in either direction.
export const RAIL = 50,
  HALF = 130,
  MIN = 206;
interface Gesture {
  id: number;
  x: number;
  start: number;
  offset: number;
  moved: boolean;
  caught: boolean;
  target: number;
}
export function mountSidebar(st: Store, save: () => void, onChange?: (compact: boolean) => void) {
  const panel = document.querySelector("aside")!,
    toggle = document.querySelector<HTMLElement>("#hide")!,
    main = document.querySelector("main")!,
    reduced = matchMedia("(prefers-reduced-motion: reduce)"),
    body = document.body;
  panel.ariaLabel = t("Sidebar");
  const edge = document.createElement("div");
  edge.id = "side-handle";
  edge.tabIndex = 0;
  edge.setAttribute("role", "separator");
  edge.setAttribute("aria-orientation", "vertical");
  edge.setAttribute("aria-label", t("Sidebar width"));
  edge.setAttribute("aria-controls", (panel.id = "sidebar"));
  edge.setAttribute("aria-valuemin", String(RAIL));
  panel.append(edge);
  const limit = () => Math.max(MIN, Math.min(492, Math.round(innerWidth * 0.43), innerWidth - 430));
  const bound = (n: number) => Math.max(MIN, Math.min(limit(), Math.round(n)));
  const preferred = () => bound(st.sideWidth || 260);
  let gesture: Gesture | null = null,
    frame = 0,
    endTimer: ReturnType<typeof setTimeout> | undefined,
    motion: Animation | undefined,
    lastWidth: number | undefined,
    compact: boolean | undefined;
  function render(width: number, direct = false) {
    const collapsed = width === RAIL;
    const changed = collapsed !== compact;
    const instant = direct || reduced.matches;
    // Dockview observes main. Give it the destination size once and move
    // the already laid-out surface while the sidebar slides. Never scale text.
    if (lastWidth !== width) {
      const from = !instant && lastWidth != null ? main.getBoundingClientRect().left : width;
      motion?.cancel();
      lastWidth = width;
      body.style.paddingLeft = width + "px";
      if (from !== width) {
        motion = main.animate(
          [{ transform: "translateX(" + (from - width) / 2 + "px)" }, { transform: "none" }],
          { duration: 235, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
        );
      }
    }
    compact = collapsed;
    body.classList.toggle("sizing-side", !!gesture);
    body.classList.toggle("side-direct", instant);
    body.classList.toggle("compact", compact);
    panel.style.width = width + "px";
    edge.setAttribute("aria-valuenow", String(width));
    edge.setAttribute("aria-valuemax", String(limit()));
    edge.setAttribute("aria-valuetext", compact ? t("Compact sidebar") : tn("pixels", width));
    toggle.setAttribute("aria-expanded", String(!compact));
    toggle.setAttribute("aria-controls", "sidebar");
    toggle.ariaLabel = toggle.dataset.tip = compact ? t("Expand sidebar") : t("Collapse sidebar");
    if (changed) onChange?.(compact);
  }
  function settle(width: number, animate = true) {
    clearTimeout(endTimer);
    body.classList.toggle("moving-side", animate);
    render(width, !animate);
    endTimer = setTimeout(
      () => {
        body.classList.remove("moving-side", "side-direct");
      },
      animate ? 250 : 0,
    );
  }
  function commit(width: number) {
    st.hide = width === RAIL;
    if (!st.hide) st.sideWidth = bound(width);
    settle(st.hide ? RAIL : preferred());
    save();
  }
  function flip() {
    if (!gesture) commit(st.hide ? preferred() : RAIL);
  }
  toggle.onclick = flip;
  toggle.setAttribute("aria-keyshortcuts", "Meta+B Control+B");
  function update(e: PointerEvent) {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    if (!g.moved && Math.abs(e.clientX - g.x) < 3) return;
    g.moved = true;
    const raw = e.clientX + g.offset;
    // On a short pull out from the rail, return to the user's previous width.
    if (e.clientX < HALF) {
      g.target = RAIL;
      g.caught = false;
    } else if (!g.caught && raw < preferred()) g.target = preferred();
    else {
      g.caught = true;
      g.target = bound(raw);
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (gesture !== g) return;
      const direct = !compact && g.target !== RAIL && g.caught && raw >= MIN;
      render(g.target, direct);
    });
  }
  function stop(e: PointerEvent | null, cancel = false) {
    const g = gesture;
    if (!g || (e && e.pointerId !== g.id)) return;
    if (e && !cancel) update(e);
    gesture = null;
    cancelAnimationFrame(frame);
    if (edge.hasPointerCapture(g.id)) edge.releasePointerCapture(g.id);
    body.classList.remove("sizing-side");
    if (cancel) {
      settle(g.start);
      return;
    }
    if (g.moved) commit(g.target);
    else flip();
  }
  edge.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary || gesture) return;
    e.preventDefault();
    const start = st.hide ? RAIL : preferred();
    edge.setPointerCapture(e.pointerId);
    body.classList.add("sizing-side");
    gesture = {
      id: e.pointerId,
      x: e.clientX,
      start,
      offset: Math.max(-6, Math.min(8, start - e.clientX)),
      moved: false,
      caught: start !== RAIL,
      target: start,
    };
  };
  edge.onpointermove = update;
  edge.onpointerup = (e) => stop(e);
  edge.onlostpointercapture = edge.onpointercancel = (e) => stop(e, true);
  window.addEventListener("blur", () => stop(null, true));
  window.addEventListener("keydown", (e) => {
    if (gesture && e.key === "Escape") {
      e.preventDefault();
      stop(null, true);
    }
  });
  edge.onkeydown = (e) => {
    const step = e.shiftKey ? 48 : 12,
      width = preferred();
    const keys: Record<string, number> = {
      Home: RAIL,
      End: limit(),
      ArrowLeft: st.hide || width <= MIN ? RAIL : bound(width - step),
      ArrowRight: st.hide ? width : bound(width + step),
      Enter: st.hide ? width : RAIL,
      " ": st.hide ? width : RAIL,
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      commit(keys[e.key]);
    }
  };
  window.addEventListener("resize", () => {
    if (!gesture) settle(st.hide ? RAIL : preferred(), false);
  });
  settle(st.hide ? RAIL : preferred(), false);
  return flip;
}
