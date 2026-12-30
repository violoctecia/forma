// Where the reader is in a conversation, and when to follow new text.
import { t } from "../language.ts";
import { ArrowDown } from "../ui/icons.ts";
import { btn } from "../ui/ui.ts";
import { notify } from "../sessions/chat-sync.ts";
import type { Chat } from "../types.ts";

// Return to the same passage after switching chats in a pane.
const readingPosition = new WeakMap<Chat, { pinned: boolean; top: number }>();
// A search hit to show once the chat is open and its history has arrived.
const wanted = new WeakMap<Chat, { message: string; until: number }>();
export function reveal(chat: Chat, message: string) {
  wanted.set(chat, { message, until: Date.now() + 15000 });
  notify(chat, "reveal");
}

export type FeedScroll = ReturnType<typeof feedScroll>;
export function feedScroll(c: Chat, feed: HTMLElement) {
  const jump = btn(
    ArrowDown,
    t("Jump to latest message"),
    () =>
      feed.scrollTo({
        top: feed.scrollHeight,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      }),
    "jump",
  );
  const atEnd = () => feed.scrollHeight - feed.clientHeight - feed.scrollTop < 30;
  const scroll = {
    pinned: false,
    // Set by the first layout. Until then there is nothing to scroll.
    positioned: false,
    jump,
    atEnd,
    update,
    showWanted,
    restore,
    remember,
  };
  function update() {
    jump.hidden = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 64;
  }
  feed.onscroll = () => {
    scroll.pinned = atEnd();
    update();
  };
  function showWanted() {
    const target = wanted.get(c);
    if (!target || !scroll.positioned) return;
    const node = ([...feed.children] as HTMLElement[]).find(
      (n) => n.dataset.messageId === target.message,
    );
    if (!node && Date.now() < target.until) return;
    wanted.delete(c);
    if (!node) return;
    scroll.pinned = false;
    // Off-screen rows only have an estimated height until they are drawn.
    const place = (left: number) => {
      if (!node.isConnected) return;
      node.scrollIntoView({ block: node.offsetHeight > feed.clientHeight ? "start" : "center" });
      update();
      if (left) requestAnimationFrame(() => place(left - 1));
    };
    place(3);
    node.classList.add("found");
    setTimeout(() => node.classList.remove("found"), 1800);
  }
  function restore() {
    if (scroll.positioned) return;
    scroll.positioned = true;
    const previous = readingPosition.get(c);
    scroll.pinned = previous?.pinned ?? !!c.history;
    if (previous && !scroll.pinned) feed.scrollTop = previous.top;
    showWanted();
  }
  function remember() {
    if (scroll.positioned) readingPosition.set(c, { pinned: scroll.pinned, top: feed.scrollTop });
  }
  return scroll;
}
