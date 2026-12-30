import { note } from "../ui/ui.ts";
import { blockReason, contextUsage } from "../sessions/connection.ts";
import { live } from "../sessions/query.ts";
import { whenIdle, working, notify } from "../sessions/chat-sync.ts";
import { compacting, run } from "./turn.ts";
import type { Chat } from "../types.ts";

export const compactionQueued = (chat: Chat) => whenIdle.has(chat);
export function compactionBlock(chat: Chat) {
  if (compacting.has(chat)) return "Сжатие уже выполняется";
  if (compactionQueued(chat)) return "";
  if (!live || !chat.session || !chat.rev || !chat.history?.length) return "Нужна история чата";
  if (chat.interactive || chat.background || (chat.writer && !chat.busy && !working(chat)))
    return "Чат открыт в другом окне";
  if (chat.syncError || !chat.canSend || (!chat.busy && blockReason(chat)))
    return "Чат недоступен для отправки";
  if (!contextUsage(chat)?.used) return "Нет данных для сжатия";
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
      return note("Сжатие отменено — чат недоступен", false);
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
    note("Сжатие добавлено в очередь", false);
    return;
  }
  const index = chat.history!.length / 2;
  chat.history!.push(null, "");
  (chat.models ??= [])[index] = { agent: chat.model, pending: true };
  (chat.sent ??= {})[index] = [];
  notify(chat, "history");
  return run(chat, index, "/compact", [], { standalone: true });
}
