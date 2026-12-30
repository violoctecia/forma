import { search } from "../search/search-dialog.ts";
import { create } from "../sidebar/chat-actions.ts";
import { closeMenu, dlg, menuOpen } from "../ui/ui.ts";
import { api, chatId, maximize } from "./dock.ts";

export function mountShortcuts(toggleSidebar: () => void) {
  window.addEventListener("keydown", (e) => {
    if (dlg.open || e.isComposing || e.defaultPrevented) return;
    const settings = document.querySelector<HTMLElement>(".appearance-popup:popover-open");
    if (settings && e.key === "Escape") return;
    if (
      e.key === "Escape" &&
      api.hasMaximizedGroup() &&
      !menuOpen() &&
      !(e.target as Element).closest("textarea,input")
    ) {
      api.exitMaximizedGroup();
      return;
    }
    const fn =
      e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && e.code === "KeyD"
        ? (
            document.getElementById("chat-" + chatId(api.activePanel)) as
              (HTMLElement & { dictate?: (() => void) | null }) | null
          )?.dictate
        : e.altKey && e.code === "KeyN"
          ? () => create()
          : (e.metaKey || e.ctrlKey) &&
            (
              {
                KeyK: search,
                KeyB: toggleSidebar,
                Enter: () => maximize(api.activeGroup),
              } as Record<string, () => void>
            )[e.code];
    if (fn) {
      e.preventDefault();
      if (!e.repeat) {
        settings?.hidePopover();
        closeMenu();
        fn();
      }
    }
  });
}
