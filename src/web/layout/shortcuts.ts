import { search } from "../search/search-dialog.ts";
import { create } from "../sidebar/chat-actions.ts";
import type { ChatElement } from "../chat/conversation.ts";
import { closeMenu, dlg, menuOpen } from "../ui/ui.ts";
import { api, chatId, maximize } from "./dock.ts";

const activeChat = () =>
  document.getElementById("chat-" + chatId(api.activePanel)) as ChatElement | null;

// 0 opens the search of the active chat. The rest goes to another match.
function finder(by: number) {
  const find = activeChat()?.find;
  return find && (() => (by ? find.step(by) : find.open()));
}

export function mountShortcuts(toggleSidebar: () => void) {
  window.addEventListener("keydown", (e) => {
    if (dlg.open || e.isComposing || e.defaultPrevented) return;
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
        ? activeChat()?.dictate
        : e.altKey && e.code === "KeyN"
          ? () => create()
          : e.metaKey && !e.ctrlKey && !e.altKey && (e.code === "KeyF" || e.code === "KeyG")
            ? finder(e.code === "KeyF" ? 0 : e.shiftKey ? -1 : 1)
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
        closeMenu();
        fn();
      }
    }
  });
}
