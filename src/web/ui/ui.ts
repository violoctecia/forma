import { t } from "../language.ts";
import openaiLogo from "./icons/openai.svg?raw";
import claudeLogo from "./icons/claude.svg?raw";
import { X, Check, CircleAlert, type Icon } from "./icons.ts";
import { mountTooltips } from "./tooltip.ts";

export type Handler = ((event: MouseEvent) => unknown) | null;

// For parts of index.html, which are always there.
export const $ = <T extends HTMLElement = HTMLElement>(s: string) =>
  document.querySelector<T>(s) as T;
export const dlg = $<HTMLDialogElement>("dialog");
export function el(cls?: string, html?: string): HTMLDivElement;
export function el<K extends keyof HTMLElementTagNameMap>(
  cls: string,
  html: string,
  tag: K,
): HTMLElementTagNameMap[K];
export function el(cls = "", html = "", tag: keyof HTMLElementTagNameMap = "div"): HTMLElement {
  const n = document.createElement(tag);
  n.className = cls;
  if (html) n.innerHTML = html;
  return n;
}
export const esc = (s: unknown) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const ic = ([grid, drawing]: Icon, n = 16) =>
  `<svg class="ui-icon" width="${n}" height="${n}" viewBox="0 0 ${grid} ${grid}" fill="currentColor" aria-hidden="true">${drawing}</svg>`;
export const logo = (m?: string) => (m === "Claude" ? claudeLogo : openaiLogo);
export function btn(
  icon: Icon | null | undefined,
  label: string,
  handler?: Handler,
  cls = "",
  key = "",
) {
  const b = el(cls, icon ? ic(icon) : "", "button");
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.dataset.tip = label;
  if (key) b.dataset.key = key;
  b.onclick = handler ?? null;
  return b;
}
export function action(
  icon: Icon | null | undefined,
  label: string,
  handler?: Handler,
  shortcut = "",
  cls = "",
) {
  const b = btn(icon, label, handler, "action " + cls);
  delete b.dataset.tip;
  b.insertAdjacentHTML(
    "beforeend",
    "<span>" + esc(label) + "</span>" + (shortcut ? "<kbd>" + esc(shortcut) + "</kbd>" : ""),
  );
  return b;
}
export const clearTip = mountTooltips($("#tip"));
let toastTimer: ReturnType<typeof setTimeout> | undefined;
// Pass false for bad news, or a function to offer an undo.
export function note(text: string, undo?: false | (() => void)) {
  const toast = $("#toast");
  clearTimeout(toastTimer);
  toast.hidden = false;
  toast.innerHTML = ic(undo === false ? CircleAlert : Check, 15) + "<span>" + esc(text) + "</span>";
  if (typeof undo === "function")
    toast.append(
      action(null, t("Undo"), () => {
        toast.hidden = true;
        undo();
      }),
    );
  toast.append(btn(X, t("Dismiss"), () => (toast.hidden = true)));
  toastTimer = setTimeout(() => (toast.hidden = true), undo ? 6500 : 2400);
}
interface Popup {
  node: HTMLElement;
  anchor: HTMLElement;
  place: () => void;
}
export interface Placement {
  above?: boolean;
  end?: boolean;
  side?: boolean;
  point?: { x: number; y: number };
  relativeTo?: Element;
}
export interface MenuItem {
  icon?: Icon | null;
  text: string;
  html?: string;
  run?: () => unknown;
  // Shown on the right, like a shortcut.
  meta?: string;
  selected?: boolean | null;
  disabled?: boolean;
}
let pop: Popup | null = null;
export function closeMenu(focus = false) {
  if (!pop) return;
  const { node, anchor } = pop;
  pop = null;
  node.remove();
  anchor?.setAttribute("aria-expanded", "false");
  anchor?.classList.remove("pressed");
  if (focus && anchor?.isConnected) anchor.focus({ preventScroll: true });
}
export function mountPopup(
  anchor: HTMLElement,
  node: HTMLElement,
  { above = false, end = false, point, side = false, relativeTo = anchor }: Placement = {},
) {
  if (pop?.anchor === anchor && !point) {
    closeMenu();
    return false;
  }
  closeMenu();
  clearTip();
  anchor.setAttribute("aria-expanded", "true");
  anchor.classList.add("pressed");
  document.body.append(node);
  const place = () => {
    const r = relativeTo.getBoundingClientRect();
    const x = side ? r.right + 13 : (point?.x ?? (end ? r.right - node.offsetWidth : r.left));
    const top = point?.y ?? r.top,
      bottom = point?.y ?? r.bottom;
    const up =
      (above && top > node.offsetHeight + 14) ||
      (bottom + node.offsetHeight + 14 > innerHeight && top > innerHeight - bottom);
    const y = side ? top - 6 : up ? top - node.offsetHeight - 6 : bottom + 6;
    node.style.left = Math.max(8, Math.min(innerWidth - node.offsetWidth - 8, x)) + "px";
    node.style.top = Math.max(8, Math.min(innerHeight - node.offsetHeight - 8, y)) + "px";
    node.style.transformOrigin = (end ? "right" : "left") + (up ? " bottom" : " top");
  };
  pop = { node, anchor, place };
  place();
  return place;
}

export function menu(
  anchor: HTMLElement,
  // A plain string is a heading, an empty one is a line.
  items: (MenuItem | string)[],
  {
    label,
    above = false,
    end = false,
    point,
    cls = "",
    side = false,
  }: Placement & { label?: string; cls?: string } = {},
) {
  const node = el("popup " + cls);
  node.setAttribute("role", "menu");
  node.setAttribute("aria-label", label || anchor.ariaLabel || t("Actions"));
  const buttons: HTMLButtonElement[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      node.append(item ? el("menu-label", esc(item)) : document.createElement("hr"));
      continue;
    }
    const { icon, html, text, run, meta, selected, disabled } = item;
    const b = action(
      icon,
      text,
      () => {
        closeMenu(true);
        run?.();
      },
      meta,
    );
    b.disabled = !!disabled;
    if (html) b.insertAdjacentHTML("afterbegin", html);
    if (selected != null) {
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(!!selected));
      if (selected) b.insertAdjacentHTML("beforeend", ic(Check, 15));
    } else b.setAttribute("role", "menuitem");
    b.tabIndex = -1;
    if (!disabled) buttons.push(b);
    node.append(b);
  }
  if (!mountPopup(anchor, node, { above, end, point, side })) return;
  node.onkeydown = (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Tab") {
      closeMenu(true);
      return;
    }
    const keys: Record<string, number> = {
      ArrowDown: i + 1,
      ArrowUp: i - 1,
      Home: 0,
      End: buttons.length - 1,
    };
    const next = keys[e.key];
    if (next == null || !buttons.length) return;
    e.preventDefault();
    buttons[(next + buttons.length) % buttons.length].focus();
  };
  (buttons.find((b) => b.ariaChecked === "true") || buttons[0])?.focus({
    preventScroll: true,
  });
}
export function menuOpen() {
  return !!pop;
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (pop && !pop.node.contains(e.target as Node) && !pop.anchor.contains(e.target as Node))
      closeMenu();
  },
  true,
);
document.addEventListener(
  "scroll",
  (e) => {
    const target = e.target as Node;
    if (!pop || pop.node.contains(target)) return;
    // Dockview can scroll its split when the trigger receives focus. Keep
    // an open picker attached even as new answers scroll the feed.
    if (pop.node.role !== "dialog") closeMenu();
    else if (target.contains(pop.anchor)) pop.place();
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    if (pop && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    }
  },
  true,
);
window.addEventListener("resize", () => {
  closeMenu();
});
window.addEventListener("blur", () => closeMenu());
document.addEventListener("dragstart", () => closeMenu());
export function modal(title: string, cls = "") {
  closeMenu();
  clearTip();
  dlg.className = cls;
  dlg.onkeydown = null;
  dlg.innerHTML = '<div class="dialog-header"><h2 id="dialog-title">' + esc(title) + "</h2></div>";
  dlg.firstElementChild!.append(btn(X, t("Close"), () => dlg.close()));
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
dlg.addEventListener("click", (e) => {
  if (e.target === dlg) {
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      dlg.close();
  }
});
export async function copyText(b: HTMLElement, value: string, message = t("Answer copied")) {
  try {
    await navigator.clipboard.writeText(value);
    if (!b.isConnected) return;
    if (!b.classList.contains("copied")) {
      const html = b.innerHTML;
      b.innerHTML = ic(Check);
      b.classList.add("copied");
      setTimeout(() => {
        b.classList.remove("copied");
        b.innerHTML = html;
      }, 1500);
    }
    note(message);
  } catch {
    note(t("The browser did not allow copying"), false);
  }
}

// The scroller extends behind both the title and the composer.
export function feedViewport(feed: HTMLElement) {
  const top =
    feed.getBoundingClientRect().top + (parseFloat(getComputedStyle(feed).scrollPaddingTop) || 0);
  const bottom = feed.parentElement!.querySelector(".wrap")!.getBoundingClientRect().top;
  return { top, bottom, height: bottom - top };
}
