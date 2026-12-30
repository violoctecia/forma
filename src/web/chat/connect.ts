// The first contact with the server, and what a reload interrupted.
import { t } from "../language.ts";
import { note } from "../ui/ui.ts";
import { st } from "../state.ts";
import { connection } from "../sessions/connection.ts";
import { startSync } from "../sessions/polling.ts";
import { live } from "../sessions/query.ts";
import { working, notify, sync } from "../sessions/chat-sync.ts";
import { request } from "./agent-request.ts";
import { forgetStatus, status, statusKnown } from "./connection-status.ts";
import { scheduleCompact } from "./compaction.ts";
import { run, type Resume } from "./turn.ts";
import type { Chat } from "../types.ts";

if (live) {
  for (const chat of st.chats) {
    if (!chat.session && !chat.codexKey && chat.q) chat.model = "Codex";
    for (const entry of chat.models || []) {
      if (entry?.pending) {
        entry.pending = false;
        entry.error = t("The connection was lost during the reload.");
      }
    }
  }
}

let reconnect: ReturnType<typeof setTimeout> | undefined;
export function showStatus() {
  if (!live) return;
  if (statusKnown()) return status();
  request({ status: true }, undefined, (data) => {
    status(data.connected);
    if (data.sessions && !connection.enabled) {
      startSync(status);
      for (const chat of st.chats) {
        if (chat.session && sessionStorage.getItem("forma.compact." + chat.id) === chat.session)
          scheduleCompact(chat);
        restoreTurn(chat).catch(() => note(t("Could not restore the stream"), false));
      }
    }
  }).catch(() => {
    status(false);
    clearTimeout(reconnect);
    reconnect = setTimeout(() => {
      if (connection.enabled) return;
      forgetStatus();
      showStatus();
    }, 5000);
  });
}

async function restoreTurn(chat: Chat) {
  const resume: Resume | null = JSON.parse(
    sessionStorage.getItem("forma.turn." + chat.id) || "null",
  );
  if (!resume || resume.key !== chat.codexKey || working(chat)) return;
  if (chat.session) await sync(chat);
  if (working(chat)) return;
  chat.history ??= [];
  chat.models ??= [];
  const index = Math.max(resume.index, chat.models.length - 1);
  const pos = Math.min(index, chat.history.length / 2);
  if (pos === chat.history.length / 2) chat.history.push(null, "");
  const info = (chat.models[pos] ??= { agent: chat.model });
  info.pending = true;
  delete info.error;
  notify(chat, "history");
  await run(chat, pos, "", [], { resume, standalone: resume.standalone });
}
