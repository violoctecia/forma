import { basename } from "node:path";
import { readdir } from "node:fs/promises";
import type { Wire } from "../../shared/types.ts";
import type { Rpc } from "./codex-spare.ts";
import { msg } from "../../shared/i18n/text.ts";

const idPart = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const additional = new RegExp("(?:^|-)(" + idPart + ")_" + idPart + "\\.jsonl$", "i");

// thread/revert can keep thread/list pointing at the original rollout.
// Only ask for a direct read when Codex has created another segment.
export async function segmentedThreads(root: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const name of await readdir(root, { recursive: true })) {
    const match = additional.exec(basename(name));
    if (match) ids.add(match[1]);
  }
  return ids;
}

export function isThreadFile(path: string, id: string): boolean {
  const name = basename(path);
  return (
    name === id + ".jsonl" ||
    name.endsWith("-" + id + ".jsonl") ||
    additional.exec(name)?.[1] === id
  );
}

export async function currentRollouts(
  rpc: Rpc,
  threads: Wire[],
  segmented?: Set<string>,
): Promise<Wire[]> {
  const verified: Wire[] = [];
  for (const thread of threads) {
    if (!segmented?.has(thread.id) || !thread.path) {
      verified.push(thread);
      continue;
    }
    // One missing segment must not hide the rest of the catalog. Never
    // fall back to the pre-revert file when we cannot verify the current one.
    try {
      const { thread: current } = await rpc("thread/read", {
        threadId: thread.id,
        includeTurns: false,
      });
      if (current?.id === thread.id && current.path && isThreadFile(current.path, thread.id))
        verified.push({ ...thread, path: current.path });
    } catch {
      /* A later catalog refresh can retry the direct read. */
    }
  }
  return verified;
}

// Use native pages for the inherited portion. A history_base inside a
// transcript is not authorization to open another file or thread.
export async function* codexTurns(rpc: Rpc, threadId: string): AsyncGenerator<Wire> {
  const visited = new Set<string | undefined>();
  let cursor: string | undefined;
  do {
    if (visited.has(cursor)) throw Error(msg("Codex repeated a page of the history"));
    visited.add(cursor);
    const page: Wire = await rpc("thread/turns/list", {
      threadId,
      limit: 12,
      sortDirection: "asc",
      itemsView: "full",
      cursor,
    });
    yield* page.data;
    cursor = page.nextCursor;
  } while (cursor);
}
