import { createHash } from "node:crypto";
import type { HistoryPatch } from "../../shared/types.ts";

interface Delta<T> {
  messages?: T[];
  patch?: Omit<HistoryPatch, "rows"> & { rows: T[] };
}

// Keep signatures only. A stale revision or cache eviction always receives
// a full snapshot. A changed row can be a replacement, insertion or removal.
export function historyDelta() {
  const snapshots = new Map<string, { rev: string; hashes: string[] }>();
  return <T>(
    id: string,
    base: string | undefined,
    rev: string,
    messages: T[] | undefined,
  ): Delta<T> => {
    if (!Array.isArray(messages)) return { messages };
    const last = snapshots.get(id);
    const hashes = messages.map((row) =>
      createHash("sha256").update(JSON.stringify(row)).digest("base64"),
    );
    snapshots.delete(id);
    if (hashes.length <= 50000) snapshots.set(id, { rev, hashes });
    if (snapshots.size > 16) snapshots.delete(snapshots.keys().next().value!);
    if (!base || base !== last?.rev) return { messages };
    let start = 0,
      tail = 0;
    const length = Math.min(last.hashes.length, hashes.length);
    while (start < length && hashes[start] === last.hashes[start]) start++;
    while (tail < length - start && hashes.at(-tail - 1) === last.hashes.at(-tail - 1)) tail++;
    return { patch: { base, start, tail, rows: messages.slice(start, hashes.length - tail) } };
  };
}
