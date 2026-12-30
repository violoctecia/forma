import { parseAnswer, t } from "../language.ts";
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
    if (bytes > 262144)
      throw Error(t("The message is {bytes} bytes. The limit is 262144 bytes.", { bytes }));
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
        ? t("Check the message text and attachments.")
        : response.status === 410
          ? t(
              "Could not tell whether the request was accepted. Check the chat history before trying again.",
            )
          : response.status === 429
            ? t("All eight Forma slots are busy. Wait for an answer to finish.")
            : response.status === 409
              ? t("The chat was updated or is already busy. Check the new messages and send again.")
              : response.status === 413
                ? t("The message is too long.")
                : t("Can't reach the local agent."),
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
        data = parseAnswer(line);
      } catch {
        throw Error(t("The connection was lost. Check the history before sending again."));
      }
      if (data.receipt) throw Object.assign(Error(data.error), { receipt: data.receipt });
      if (data.error)
        throw Error(
          /already has an active writer/i.test(data.error)
            ? t("The chat is open in Codex. Check the queue before trying again.")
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
