import type { Frame, Wire } from "../../shared/types.ts";
import type { Rpc } from "./codex-spare.ts";
import type { QueueOwner } from "./native-queue.ts";
import { msg } from "../../shared/i18n/text.ts";

export interface Owner extends QueueOwner {
  cwd: string;
}
// The threads this server is answering right now, and those whose queue it changes.
export const owners = new Map<string, Owner>();
export const changing = new Set<string>();

export async function enqueue(
  rpc: Rpc,
  threadId: string,
  input: Wire[],
  clientUserMessageId: string,
): Promise<Frame> {
  const params = { threadId, input, clientUserMessageId };
  const ack = await rpc("thread/queue/add", params);
  if (ack.queuedSubmission?.clientUserMessageId !== clientUserMessageId)
    throw Error(msg("Could not confirm the queue. Check the chat in Codex before trying again."));
  return { queued: clientUserMessageId, done: true };
}
