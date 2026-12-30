import { $, dlg } from "../ui/ui.ts";

// Forma.app has no title bar of its own. The top of the sidebar and of the chats
// moves the window, as any other title bar does. Only the page knows which place
// there is empty, so it tells the app about a press on one.
declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        bar?: { postMessage(what: "press" | "zoom"): void };
        update?: { postMessage(what: "install"): void };
      };
    };
  }
}
const start = $("#empty");
const controls = "button, a, input, textarea, [draggable=true], [role=separator]";

export function mountWindowBar(): void {
  const native = window.webkit?.messageHandlers?.bar;
  if (!native) return;
  const root = document.documentElement;
  // The height is zero in full screen, where there is nothing to move.
  const onBar = ({ target, clientY, button }: MouseEvent) =>
    button === 0 &&
    target instanceof Element &&
    clientY < parseFloat(root.style.getPropertyValue("--strip")) &&
    // The shade around an open dialog is the dialog itself. Its box starts lower.
    (target === dlg
      ? clientY < dlg.getBoundingClientRect().top
      : (!!target.closest("#sidebar, .pane-heading") ||
          (!start.hidden && !!target.closest("main"))) &&
        !target.closest(controls));
  document.addEventListener("mousedown", (e) => {
    if (onBar(e)) native.postMessage("press");
  });
  document.addEventListener("dblclick", (e) => {
    // One of several chats grows inside the window instead.
    const chat = (e.target as Element).closest(".pane-heading");
    if (onBar(e) && !(chat && document.querySelector("#dock.split"))) native.postMessage("zoom");
  });
}
