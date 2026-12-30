// Hands queued messages to a Claude process that only waits for its background task.
import { parseAnswer, t } from "../language.ts";
import { accessMode } from "../composer/access.ts";
import { followups } from "./queue-client.ts";
import { imagePayload, filePayload } from "../composer/attachments.ts";
import { note } from "../ui/ui.ts";
import { linkId, message } from "./outgoing-message.ts";
import type { AccessMode } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

// Holding a Claude writer for a background task does not occupy the composer.
export const idleClaude = new WeakMap<
  Chat,
  { ticket: string; parentId: string; key: string; mode: AccessMode }
>();
export const offering = new WeakMap<Chat, Promise<void>>();
export const backgroundOnly = (chat: Chat) => idleClaude.has(chat);
export async function offerNext(chat: Chat): Promise<void> {
  const owner = idleClaude.get(chat);
  const [entry] = followups(chat);
  if (!owner || !entry || offering.has(chat)) return;
  if (entry.mode !== owner.mode || entry.mode !== accessMode(chat))
    return note(t("Permissions changed. The message is still queued."), false);
  if (entry.text.trim() === "/compact")
    return note(t("Compaction will start after the background task."), false);
  const task = (async () => {
    try {
      const text = await message(entry.text, entry.refs);
      const images = await imagePayload(entry.refs);
      const files = await filePayload(entry.refs, owner.key);
      const current = followups(chat)[0];
      if (idleClaude.get(chat) !== owner || current?.id !== entry.id || current.text !== entry.text)
        return;
      const response = await fetch("/__forma/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forma": "1" },
        body: JSON.stringify({
          ...owner,
          clientId: entry.id,
          session: chat.session,
          text,
          images,
          files,
          settings: chat.claudeSettings,
          chatRefs: entry.refs
            .filter((r) => r.kind === "chat")
            .map(linkId)
            .filter(Boolean),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok || parseAnswer(await response.text()).accepted !== entry.id) {
        if (idleClaude.get(chat) === owner)
          note(t("Claude did not accept the message. It is still queued."), false);
      }
    } catch {
      if (followups(chat).some((e) => e.id === entry.id))
        note(t("No confirmation from Claude. Check the history before trying again."), false);
    }
  })();
  offering.set(chat, task);
  try {
    await task;
  } finally {
    offering.delete(chat);
    if (idleClaude.has(chat) && idleClaude.get(chat) !== owner) void offerNext(chat);
  }
}
