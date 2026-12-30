import type { Frame } from "../shared/types.ts";
import type { Emit } from "./access-server.ts";
import type { Rpc } from "./codex/codex-spare.ts";

// Provider-specific sampling, one transient suggestion per finished turn.
const predictions = new Map<string, { cancel: () => void; finished: Promise<void> }>();
export const predicting = (id: string): boolean => predictions.has(id);

export async function cancelPrediction(id: string): Promise<void> {
  const task = predictions.get(id);
  if (!task) return;
  task.cancel();
  await task.finished;
}

export async function finishWithPrediction(
  event: Emit,
  result: Frame,
  sample: (() => unknown) | null,
  stop: () => unknown,
  timeout = 12000,
): Promise<void> {
  if (!sample) return event(result);
  const id = result.session!;
  const controller = new AbortController();
  let resolve!: () => void;
  const finished = new Promise<void>((done) => {
    resolve = done;
  });
  const cancel = () => controller.abort();
  const task = { cancel, finished };
  predictions.set(id, task);
  const timer = setTimeout(cancel, timeout);
  try {
    event({ ...result, predicting: true });
    const text = await Promise.race([
      sample(),
      new Promise<null>((done) =>
        controller.signal.addEventListener("abort", () => done(null), { once: true }),
      ),
    ]);
    if (!controller.signal.aborted && typeof text === "string") {
      const suggestion = text.trim();
      if (
        suggestion.length <= 500 &&
        /[\p{L}\p{N}]/u.test(suggestion) &&
        !suggestion.startsWith("/")
      )
        event({ suggestion });
    }
  } catch {
    // A failed prediction must never turn an already delivered answer into an error.
  } finally {
    clearTimeout(timer);
    if (controller.signal.aborted) {
      try {
        await stop();
      } catch {}
    }
    if (predictions.get(id) === task) predictions.delete(id);
    resolve();
  }
}

export async function sampleCodex(
  rpc: Rpc,
  threadId: string,
  turnId: string | undefined,
): Promise<string | null> {
  const response = await rpc("thread/sample", {
    threadId,
    expectedTurnId: turnId,
    turnTrigger: "automation",
    effort: "low",
    disableMcp: true,
    prompt:
      "Predict the user's next message in their own words and language, under 20 words. Output only that message. If there is no obvious next step, return nothing. Never imitate system notifications or use tools.",
  });
  return response.sourceTurnId === turnId ? response.text : null;
}
