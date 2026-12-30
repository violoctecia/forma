import type { Message, QueueView, Wire } from "../../shared/types.ts";
import type { Rpc } from "./codex-spare.ts";
import { question } from "../../shared/reply-format.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { msg } from "../../shared/i18n/text.ts";

// A queued message that was also sent into the running turn.
export interface Receipt {
  rpc: Rpc;
  threadId: string;
  item: Wire;
  failed?: boolean;
  cleanup?: Promise<void>;
}
export type Receipts = Map<string, Receipt>;
// The turn that holds the thread right now.
export interface QueueOwner {
  rpc: Rpc;
  active: boolean;
  turnId?: string;
  receipts?: Receipts;
}

export async function listQueue(rpc: Rpc, threadId: string): Promise<Wire[]> {
  const items: Wire[] = [];
  const visited = new Set<string | undefined>();
  let cursor: string | undefined;
  do {
    if (visited.has(cursor)) throw Error(msg("Codex repeated a page of the queue"));
    visited.add(cursor);
    const page: Wire = await rpc("thread/queue/list", { threadId, cursor, limit: 100 });
    items.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

// Only the editable text is sent to the UI. Preserve attachments, citations
// and other context in the original input when editing a submission.
function parts(item: Wire): { prefix: string; text: string; editable: boolean } {
  const texts = item.input.filter((x: Wire) => x.type === "text");
  const text: string = texts.map((x: Wire) => x.text).join("\n");
  const editable = texts.length <= 1 && !texts[0]?.text_elements?.length;
  const reply = question(text);
  if (reply.refs && !text.trimStart().startsWith("# Response annotations:")) {
    const prefix = text.slice(0, text.length - reply.text.length).trimEnd() + "\n\n";
    return { prefix, text: reply.text, editable };
  }
  const match =
    /^\s*# (?:Response annotations|Files mentioned by the user):[\s\S]*?^## My request:[ \t]*\r?\n/m.exec(
      text,
    );
  const prefix = match?.index === 0 ? match[0] : "";
  return { prefix, text: text.slice(prefix.length), editable };
}

export function queueView(
  items: Wire[],
  canSteer = false,
  receipts?: Receipts,
  messages?: Pick<Message, "role" | "clientId">[],
): QueueView {
  const delivered =
    items.length && messages?.length
      ? new Set(messages.flatMap((m) => (m.role === "user" && m.clientId ? [m.clientId] : [])))
      : null;
  return {
    version: createHash("sha256").update(JSON.stringify(items)).digest("hex"),
    canSteer,
    items: items.map((item) => {
      const { text, editable, prefix } = parts(item);
      const images = item.input.filter((x: Wire) => /image/i.test(x.type)).length;
      const receipt = receipts?.get(item.clientUserMessageId);
      return {
        id: item.clientUserMessageId,
        key: item.id,
        text,
        editable,
        images,
        steering: !!receipt && !receipt.failed,
        delivered: !!receipt?.failed || !!delivered?.has(item.clientUserMessageId),
        preview: text.trim() || (images ? msg("Image") : prefix ? msg("Quote") : msg("Attachment")),
      };
    }),
  };
}

// turn/steer only acknowledges submission. The native userMessage receipt
// may precede the RPC response, follow it, or never arrive after Stop.
// Keep the queued copy until Codex has recorded that exact message.
export function recordSteer(owner: QueueOwner | undefined, clientId: string): void {
  const receipt = owner?.receipts?.get(clientId);
  if (!receipt || receipt.cleanup) return;
  receipt.cleanup = (async () => {
    const { rpc, threadId, item } = receipt;
    const current = (await listQueue(rpc, threadId)).find((x) => x.id === item.id);
    if (current) {
      // Never discard an edit made in another client during delivery.
      if (!isDeepStrictEqual(current, item)) throw Error("The queue has changed");
      const result = await rpc("thread/queue/delete", { threadId, queuedSubmissionId: item.id });
      if (!result?.deleted) throw Error("The deletion was not confirmed");
    }
    owner!.receipts!.delete(clientId);
  })().catch(() => {
    receipt.failed = true;
  });
}

export async function finishSteers(owner: QueueOwner | undefined): Promise<void> {
  if (!owner?.receipts?.size) return;
  const cleanups = Array.from(owner.receipts.values(), (r) => r.cleanup).filter(Boolean);
  if (!cleanups.length) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.all(cleanups),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function changeQueue(
  rpc: Rpc,
  threadId: string,
  data: Wire,
  owner?: QueueOwner,
): Promise<void> {
  const items = await listQueue(rpc, threadId);
  const index = items.findIndex((x) => x.id === data.key);
  if (index < 0 || queueView(items).version !== data.version)
    throw Error(msg("The queue has already changed. Check it and try again."));
  const item = items[index];
  const clientId = item.clientUserMessageId;
  const prior = owner?.receipts?.get(clientId);
  if (prior && !(prior.failed && data.op === "delete"))
    throw Error(msg("This message has already been sent to steer the answer."));
  const params = { threadId, queuedSubmissionId: item.id };
  switch (data.op) {
    case "edit": {
      const { editable, prefix } = parts(item);
      if (!editable || typeof data.text !== "string" || !data.text.trim())
        throw Error(msg("Check the message text."));
      const input = item.input.slice();
      const at = input.findIndex((x: Wire) => x.type === "text");
      const block = { type: "text", text: prefix + data.text, text_elements: [] };
      if (at < 0) input.unshift(block);
      else input[at] = { ...input[at], text: block.text };
      await rpc("thread/queue/update", {
        ...params,
        input,
        responsesapiClientMetadata: item.responsesapiClientMetadata,
      });
      break;
    }
    case "up":
    case "down": {
      const to = index + (data.op === "up" ? -1 : 1);
      if (!items[to]) throw Error(msg("The order has changed."));
      const ids = items.map((x) => x.id);
      [ids[index], ids[to]] = [ids[to], ids[index]];
      await rpc("thread/queue/reorder", { threadId, queuedSubmissionIds: ids });
      break;
    }
    case "steer": {
      if (!owner?.active || data.turn !== owner.turnId)
        throw Error(msg("The answer has already changed. Check the queue."));
      const receipt: Receipt = { rpc, threadId, item };
      (owner.receipts ??= new Map()).set(clientId, receipt);
      try {
        const ack = await owner.rpc("turn/steer", {
          threadId,
          expectedTurnId: owner.turnId,
          input: item.input,
          clientUserMessageId: clientId,
          responsesapiClientMetadata: item.responsesapiClientMetadata,
        });
        if (ack.turnId !== owner.turnId)
          throw Error(msg("Could not confirm the steering. Check the history and the queue."));
      } catch (error) {
        if (!receipt.cleanup) owner.receipts!.delete(clientId);
        throw error;
      }
      break;
    }
    case "delete":
      if (!(await rpc("thread/queue/delete", params)).deleted)
        throw Error(msg("The message has already left the queue."));
      break;
    default:
      throw Error(msg("Unknown action."));
  }
}
