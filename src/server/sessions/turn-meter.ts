import type { LiveWork, Usage, Wire, Work } from "../../shared/types.ts";

// Codex reports a thread total plus the last model call. Ignore duplicate
// snapshots and start from the last call when no earlier total is available.
export function countCodexOutput(
  work: Work | undefined,
  usage: Usage | undefined,
  previous?: number,
) {
  if (!work || usage?.output === undefined || !Number.isFinite(usage.output)) return;
  const total = usage.outputTotal;
  const delta =
    Number.isFinite(previous) && Number.isFinite(total) && total! >= previous!
      ? total! - previous!
      : usage.output;
  if (delta > 0) work.output = (work.output || 0) + delta;
}

// Claude emits cumulative snapshots per model message. Several tool calls
// (and repeated blocks with the same message id) can belong to one answer.
export function countClaudeOutput(work: LiveWork | undefined, id: string | undefined, usage: Wire) {
  const count = usage?.output_tokens;
  if (!work || !id || !Number.isFinite(count) || count <= 0) return;
  const counts = (work.messageCounts ??= {});
  const key = "id:" + id;
  const prior = counts[key] || 0;
  if (count <= prior) return;
  counts[key] = count;
  work.output = (work.output || 0) + count - prior;
  return work.output;
}
