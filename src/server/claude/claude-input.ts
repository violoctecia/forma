import { randomUUID } from "node:crypto";
import { question } from "../../shared/reply-format.ts";
import type { UUID } from "node:crypto";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

type Content = Exclude<SDKUserMessage["message"]["content"], string>;
type ImageType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

// What the person sends to a running session: the first request and follow-ups.
export function claudeInput(uid: string, text: string, images: string[]) {
  function message(text: string, images: string[], uuid: UUID): SDKUserMessage {
    const content: Content = images.map((url) => {
      const [prefix, data] = url.split(",");
      return {
        type: "image",
        source: { type: "base64", media_type: prefix.slice(5, -7) as ImageType, data },
      };
    });
    // Claude expands a slash command at the start of the last text block.
    const parsed = question(text);
    const parts =
      (parsed.refs || parsed.files) && /^\/[\w-]/u.test(parsed.text)
        ? [text.slice(0, text.lastIndexOf(parsed.text)).replace(/\n$/, ""), parsed.text]
        : [text];
    for (const part of parts) if (part.trim()) content.push({ type: "text", text: part });
    return {
      type: "user",
      uuid,
      session_id: uid,
      parent_tool_use_id: null,
      message: { role: "user", content },
    };
  }
  // Keep one SDK writer while its terminals are alive. Never start another CLI to send a follow-up.
  let inbox = Promise.withResolvers<SDKUserMessage | null>();
  async function* prompt() {
    yield message(text, images, randomUUID());
    for (;;) {
      const input = await inbox.promise;
      if (!input) return;
      inbox = Promise.withResolvers();
      yield input;
    }
  }
  return {
    message,
    prompt,
    // Null ends the session.
    send: (input: SDKUserMessage | null) => inbox.resolve(input),
  };
}
