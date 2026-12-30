import { live } from "../sessions/query.ts";
import { working } from "../sessions/chat-sync.ts";
import type { Agent, Frame } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

interface Payload {
  action?: string;
  key?: string;
  clientId?: string;
  text?: string;
  queue?: boolean;
  [extra: string]: unknown;
}
type Receive = (frame: Frame) => void;
// The server names the entry it could not confirm.
export type Failure = Error & { receipt?: string };

export async function request(
  payload: Payload,
  signal: AbortSignal | undefined,
  receive: Receive,
  agent: Agent = "Codex",
) {
  let ended = false;
  const frame = (x: Frame) => {
    if (x.done) ended = true;
    receive(x);
  };
  try {
    await transport(payload, signal, frame, agent);
    if (ended || !payload.clientId || payload.queue) return;
  } catch (error) {
    if (ended) return;
    if (signal?.aborted || !payload.clientId || payload.queue || !(error instanceof TypeError))
      throw error;
  }
  // Chrome can reject fetch before pagehide. Never submit text again here.
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (signal!.aborted) throw signal!.reason;
  try {
    await transport(
      { action: "resume-turn", clientId: payload.clientId, key: payload.key },
      signal,
      frame,
      agent,
    );
  } catch (error) {
    if (!ended) throw error;
  }
}
async function transport(
  payload: Payload,
  signal: AbortSignal | undefined,
  receive: Receive,
  agent: Agent,
) {
  if (payload.text) {
    const bytes = new TextEncoder().encode(payload.text).length;
    if (bytes > 262144) throw Error("Размер сообщения " + bytes + " байт. Лимит 262144 байта.");
  }
  const response = await fetch(
    payload.action === "resume-turn"
      ? "/__forma/sessions"
      : agent === "Claude"
        ? "/__forma/claude"
        : "/__forma/codex",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Forma": "1" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok)
    throw Error(
      response.status === 400
        ? "Проверь текст и вложения сообщения."
        : response.status === 410
          ? "Не удалось установить, принят ли запрос. Перед повтором проверь историю чата."
          : response.status === 429
            ? "Заняты все восемь слотов Forma. Дождись завершения одного ответа."
            : response.status === 409
              ? "Чат обновился или уже занят. Проверь новые сообщения и отправь ещё раз."
              : response.status === 413
                ? "Слишком длинное сообщение."
                : "Нет связи с локальным агентом.",
    );
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    // A proxy or a single JSON response can omit the final newline.
    const lines = (buffer + (value || "")).split("\n");
    buffer = done ? "" : lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      let data: Frame;
      try {
        data = JSON.parse(line);
      } catch {
        throw Error("Соединение прервалось. Проверь историю перед повторной отправкой.");
      }
      if (data.receipt) throw Object.assign(Error(data.error), { receipt: data.receipt });
      if (data.error)
        throw Error(
          /already has an active writer/i.test(data.error)
            ? "Чат открыт в Codex. Проверь очередь перед повтором."
            : data.error,
        );
      receive(data);
    }
    if (done) break;
  }
}

// Codex needs most of a second before its first turn. Spend it while the
// message is still being typed. A failure only means an ordinary start.
let prepared = 0;
export function prepareTurn(chat: Chat) {
  if (
    !live ||
    chat.model !== "Codex" ||
    working(chat) ||
    chat.writer ||
    Date.now() - prepared < 45000
  )
    return;
  prepared = Date.now();
  fetch("/__forma/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forma": "1" },
    body: JSON.stringify({ action: "prepare", session: chat.session, projectKey: chat.projectKey }),
  }).catch(() => {});
}
