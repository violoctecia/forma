import { t } from "../language.ts";
import { timeline, type Timeline } from "./work-history.ts";
import { el } from "../ui/ui.ts";
import { preserveSelection } from "./selection.ts";
import type { FeedView, MessageView, Rendered } from "./message-view.ts";

export function historyView(
  view: FeedView,
  { user, reply }: MessageView,
  updateActivity: () => void,
) {
  const { chat: c, feed, rendered, scroll } = view;
  // Only replace changed rows. Keep the composer, selection and scroll position
  // mounted while another client appends to the same conversation.
  function renderHistory() {
    const restoreSelection = preserveSelection(feed);
    const stay = !restoreSelection && (scroll.pinned || scroll.atEnd() || !rendered.length);
    if (restoreSelection) scroll.pinned = false;
    const history = c.history || [];
    feed.classList.toggle("long-history", !!c.session && history.length > 100);
    const next = history.map((text, i) =>
      JSON.stringify([
        text,
        i % 2
          ? c.models?.[(i - 1) / 2]
          : [c.sent?.[i / 2], c.userInfo?.[i / 2]?.before, c.userInfo?.[i / 2]?.time],
      ]),
    );
    function remove(entry?: Rendered) {
      entry?.before?.remove();
      if (entry?.node) {
        view.observer?.unobserve(entry.node);
        entry.node.remove();
      }
    }
    for (const entry of rendered.splice(next.length)) remove(entry);
    feed.querySelector(".sync-pending")?.remove();
    if (history.length) feed.querySelector(".welcome")?.remove();
    for (let i = 0; i < history.length; i++) {
      if (rendered[i]?.key === next[i]) {
        // The journal names a message after it was sent. Keep its bubble.
        if (!(i % 2) && rendered[i].node && c.userInfo?.[i / 2]?.id)
          rendered[i].node!.dataset.messageId = c.userInfo![i / 2].id;
        continue;
      }
      remove(rendered[i]);
      const text = history[i];
      let node: HTMLElement | undefined, before: Timeline | undefined;
      if (text != null) {
        if (i % 2) reply(text, false, c.models?.[(i - 1) / 2], (i - 1) / 2);
        else {
          const info = c.userInfo?.[i / 2];
          if (info?.before?.length) {
            before = timeline(c.session);
            feed.append(before);
            before.update(info.before);
          }
          user(text, c.sent?.[i / 2], info);
        }
        node = feed.lastElementChild as HTMLElement;
      }
      rendered[i] = { key: next[i], node, before };
      if (node && i + 1 < rendered.length) {
        let j = i + 1;
        while (j < rendered.length && !rendered[j]?.node) j++;
        const anchor = rendered[j]?.before || rendered[j]?.node;
        if (anchor?.parentNode === feed) anchor.before(...(before ? [before, node] : [node]));
      }
    }
    if (c.session && !history.length)
      feed.append(
        el("sync-pending", c.rev ? t("No messages in this chat yet") : t("Loading history…")),
      );
    updateActivity();
    restoreSelection?.();
    if (stay && c.session) {
      scroll.pinned = true;
      feed.scrollTop = feed.scrollHeight;
    }
    scroll.showWanted();
    scroll.update();
  }
  return renderHistory;
}
