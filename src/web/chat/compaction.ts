import { t } from "../language.ts";
import { note } from "../ui/ui.ts";
import { blockReason, contextUsage } from "../sessions/connection.ts";
import { live } from "../sessions/query.ts";
import { whenIdle, working, notify } from "../sessions/chat-sync.ts";
import { compacting, run } from "./turn.ts";
import type { Chat } from "../types.ts";

export const compactionQueued = (chat: Chat) => whenIdle.has(chat);
export function compactionBlock(chat: Chat) {
  if (compacting.has(chat)) return t("Already compacting");
  if (compactionQueued(chat)) return "";
  if (!live || !chat.session || !chat.rev || !chat.history?.length) return t("Chat history needed");
  if (chat.interactive || chat.background || (chat.writer && !chat.busy && !working(chat)))
    return t("The chat is open in another window");
  if (chat.syncError || !chat.canSend || (!chat.busy && blockReason(chat)))
    return t("This chat can't receive messages");
  if (!contextUsage(chat)?.used) return t("Nothing to compact");
  return "";
}

// A toolbar command has its own turn. It must never borrow or restore the
// composer's text, quotes, pasted images, or queued messages.
export function scheduleCompact(chat: Chat) {
  const { session, model } = chat;
  sessionStorage.setItem("forma.compact." + chat.id, session!);
  whenIdle.set(chat, () => {
    sessionStorage.removeItem("forma.compact." + chat.id);
    if (chat.session !== session || chat.model !== model || compactionBlock(chat)) {
      notify(chat, "state");
      return note(t("Compaction canceled: chat unavailable"), false);
    }
    compactContext(chat);
  });
}
export function compactContext(chat: Chat) {
  if (whenIdle.delete(chat)) {
    sessionStorage.removeItem("forma.compact." + chat.id);
    return notify(chat, "state");
  }
  if (compactionBlock(chat)) return;
  if (working(chat) || chat.busy || chat.queueing) {
    scheduleCompact(chat);
    notify(chat, "state");
    note(t("Compaction queued"), false);
    return;
  }
  const index = chat.history!.length / 2;
  chat.history!.push(null, "");
  (chat.models ??= [])[index] = { agent: chat.model, pending: true };
  (chat.sent ??= {})[index] = [];
  notify(chat, "history");
  return run(chat, index, "/compact", [], { standalone: true });
}
