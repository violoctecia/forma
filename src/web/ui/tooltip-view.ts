import { inHoverGap, type Side } from "./hover-gap.ts";
import "./tooltip.css";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const ease = "cubic-bezier(.22, .8, .22, 1)";
const margin = 8;
interface Shown {
  anchor: HTMLElement;
  rect: DOMRect;
  side: Side;
  through: boolean;
  popup: DOMRect;
  text?: string;
  key?: string;
  tipLines?: string;
  body: HTMLElement;
  group: Element | null;
}

const fit = (pos: number, max: number) => Math.round(Math.max(margin, Math.min(max - margin, pos)));

function placement(
  anchor: HTMLElement,
  rect: DOMRect,
  width: number,
  height: number,
): { side: Side; x: number; y: number } {
  const center = rect.left + rect.width / 2;
  const rail = anchor.closest(".compact aside");
  if (rail && rect.right + 12 + width + margin <= innerWidth) {
    return {
      side: "right",
      x: Math.round(rect.right + 12),
      y: fit(rect.top + (rect.height - height) / 2, innerHeight - height),
    };
  }
  const above = rect.top >= height + 7 + margin || rect.top > innerHeight - rect.bottom;
  const pane = anchor.closest(".chat")?.getBoundingClientRect();
  const left = Math.max(0, pane?.left ?? 0);
  const right = Math.min(innerWidth, pane?.right ?? innerWidth);
  const x = center - width / 2;
  return {
    side: above ? "top" : "bottom",
    x:
      right - left >= width + margin * 2
        ? Math.round(left + fit(x - left, right - left - width))
        : fit(x, innerWidth - width),
    y: fit(above ? rect.top - height - 7 : rect.bottom + 7, innerHeight - height),
  };
}

function neighbors(a: Shown, b: Shown) {
  if (a.side !== b.side || a.group !== b.group) return false;
  const dx = Math.abs(a.rect.left + a.rect.width / 2 - b.rect.left - b.rect.width / 2);
  const dy = Math.abs(a.rect.top + a.rect.height / 2 - b.rect.top - b.rect.height / 2);
  return (
    (dy < 12 && dx < 190 && dx <= (a.rect.width + b.rect.width) / 2 + 36) ||
    (dy < 72 && (dx < 15 || Math.abs(a.rect.left - b.rect.left) < 8))
  );
}

function caption(text: string, key?: string) {
  const body = document.createElement("span");
  body.className = "tip-body";
  const label = document.createElement("span");
  label.textContent = text;
  body.append(label);
  if (key) {
    const kbd = document.createElement("kbd");
    kbd.textContent = key;
    body.append(kbd);
  }
  return body;
}

const offset = { top: "0, 3px", bottom: "0, -3px", right: "-3px, 0" };
const origin = { top: "center bottom", bottom: "center top", right: "left center" };

// Measure the new caption at its natural size. Only the shell changes size,
// so text never stretches or reflows while moving between triggers.
export function tooltipView(node: HTMLElement) {
  let last: Shown | null | undefined,
    motion: Animation | null | undefined,
    exit: Animation | null | undefined;
  function inGap(event: MouseEvent) {
    return last && !last.through && inHoverGap(event, last.rect, last.popup, last.side);
  }

  function reset() {
    if (node.hidden) return;
    exit?.cancel();
    exit = null;
    motion?.cancel();
    motion = null;
    last = null;
    node.hidden = true;
    node.replaceChildren();
  }

  function show(anchor: HTMLElement, panel?: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    const { tip: text, key, tipLines } = anchor.dataset;
    const previous = last;
    if (
      !exit &&
      previous?.anchor === anchor &&
      previous.text === text &&
      previous.key === key &&
      previous.tipLines === tipLines &&
      previous.rect.left === rect.left &&
      previous.rect.top === rect.top &&
      previous.rect.width === rect.width &&
      previous.rect.height === rect.height
    )
      return;

    // Retarget from the current painted frame even if a third button is
    // reached before the previous transition has finished.
    const from = previous && node.getBoundingClientRect();
    const opacity = previous && getComputedStyle(node).opacity;
    const ink = previous && Number(getComputedStyle(previous.body).opacity);
    exit?.cancel();
    exit = null;
    motion?.cancel();
    const body = panel || caption(text!, key);
    body.classList.toggle("multiline", tipLines !== undefined);
    if (node.firstElementChild !== body) node.replaceChildren(body);
    node.classList.toggle("multiline", tipLines !== undefined);
    node.inert = false;
    node.hidden = false;
    const width = node.offsetWidth,
      height = node.offsetHeight;
    const { x, y, side } = placement(anchor, rect, width, height);
    node.style.left = x + "px";
    node.style.top = y + "px";
    node.style.transformOrigin = origin[side];
    node.dataset.side = side;
    // These captions lie on the neighboring chats. Taking the pointer there
    // would hide the controls of the row under it.
    const through = !!anchor.closest(".thread-actions");
    node.classList.toggle("through", through);
    last = {
      anchor,
      rect,
      side,
      through,
      popup: new DOMRect(x, y, width, height),
      text,
      key,
      tipLines,
      body,
      group: anchor.closest(".chat, aside, .popup"),
    };
    if (reducedMotion.matches) return;

    if (previous && neighbors(previous, last)) {
      motion = node.animate(
        [
          {
            transform: `translate(${from!.left - x}px, ${from!.top - y}px)`,
            width: from!.width + "px",
            height: from!.height + "px",
            opacity,
          },
          { transform: "none", width: width + "px", height: height + "px", opacity: 1 },
        ],
        { duration: 155, easing: ease },
      );
      if (previous.anchor === anchor || (previous.text === text && previous.key === key)) return;
      // Fade through, never draw two labels on top of one another.
      // Skip the exit for buttons crossed before their label became visible.
      const fadeOut = ink! > 0.15 ? 36 : 0;
      if (fadeOut) {
        const old = previous.body.cloneNode(true) as HTMLElement;
        old.inert = true;
        old.setAttribute("aria-hidden", "true");
        old.style.position = "absolute";
        node.append(old);
        old.animate([{ opacity: ink! }, { opacity: 0 }], {
          duration: fadeOut,
          fill: "forwards",
        }).onfinish = () => old.remove();
      }
      body.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: fadeOut,
        duration: 100,
        easing: ease,
        fill: "backwards",
      });
    } else {
      motion = node.animate(
        [
          { opacity: 0, transform: "translate(" + offset[side] + ") scale(.975)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 145, easing: ease },
      );
    }
  }
  function hide(immediate: boolean) {
    if (immediate || reducedMotion.matches || !last) return reset();
    node.inert = true;
    // Keep the painted position available if the pointer returns mid-fade.
    if (motion?.playState === "running") motion.pause();
    const fade = node.animate(
      [
        { opacity: getComputedStyle(node).opacity, scale: "1" },
        { opacity: 0, scale: ".985" },
      ],
      { duration: 95, easing: "ease-out", fill: "forwards" },
    );
    exit = fade;
    fade.onfinish = () => {
      if (exit === fade) reset();
    };
  }
  return { show, hide, inGap };
}
