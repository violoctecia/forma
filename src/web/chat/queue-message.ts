import { t } from "../language.ts";
import { accessMode } from "../composer/access.ts";
import {
  queueState,
  refreshQueue,
  invalidateQueue,
  followups,
  storeFollowups,
} from "./queue-client.ts";
import { imagePayload, releaseImages, filePayload } from "../composer/attachments.ts";
import { note } from "../ui/ui.ts";
import { save } from "../state.ts";
import { connection } from "../sessions/connection.ts";
import { jobs, working, notify, sync } from "../sessions/chat-sync.ts";
import { request } from "./agent-request.ts";
import { offerNext } from "./claude-handoff.ts";
import { message } from "./outgoing-message.ts";
import type { Reference } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

// Keep the draft intact until the native app server acknowledges this exact
// client id. The journal, not an optimistic bubble, adds the message once.
export async function queueMessage(chat: Chat, text: string, refs: Reference[]) {
  if (chat.queueing) return;
  if (chat.model === "Claude") {
    if (!working(chat) || !chat.session || text.startsWith("!")) return;
    try {
      storeFollowups(chat, [
        ...followups(chat),
        { text, refs, id: crypto.randomUUID(), mode: accessMode(chat) },
      ]);
    } catch {
      return note(t("No room for the queue. The message is still in the input field."), false);
    }
    chat.draft = "";
    chat.context = [];
    save();
    notify(chat, "restore");
    void offerNext(chat);
    return;
  }
  if (refs.some((r) => r.kind === "chat"))
    return note(t("A chat reference can be sent once the answer finishes."), false);
  const controller = new AbortController();
  const clientId = crypto.randomUUID();
  const running = working(chat);
  if (!running) jobs.set(chat, controller);
  const state = queueState(chat);
  let sent!: () => void;
  state.sending = new Promise<void>((resolve) => {
    sent = resolve;
  });
  invalidateQueue(chat);
  chat.queueing = true;
  notify(chat, "state");
  let accepted = false;
  try {
    await request(
      {
        key: (chat.codexKey ??= crypto.randomUUID()),
        session: chat.session,
        rev: chat.rev,
        text: await message(text, refs),
        images: await imagePayload(refs),
        files: await filePayload(refs, chat.codexKey),
        clientId,
        queue: true,
      },
      controller.signal,
      (data) => {
        if (data.queued === clientId) accepted = true;
      },
    );
    if (!accepted) throw Error(t("No confirmation. Check the queue in Codex before trying again."));
  } catch (error) {
    if (!accepted) note((error as Error).message, false);
  } finally {
    if (accepted) {
      if (running) (state.local ??= new Set()).add(clientId);
      const pending = { id: clientId, preview: text || refs[0]?.label || t("Quote") };
      if (connection.queue)
        state.items = [...(state.items || []).filter((x) => x.id !== clientId), pending];
      else (chat.queued ??= []).push(pending);
      chat.context = (chat.context || []).filter((r) => !refs.includes(r));
      refs
        .filter((r) => r.kind === "quote")
        .forEach((ref, i) => {
          (chat.localQuotes ??= {})["reply:" + clientId + ":" + i] = ref;
        });
      releaseImages(refs);
      if (chat.draft?.trim() === text) chat.draft = "";
      save();
    }
    if (!running) jobs.delete(chat);
    delete chat.queueing;
    sent();
    notify(chat, accepted ? "restore" : "state");
    if (accepted) await refreshQueue(chat);
    await sync(chat);
  }
}
