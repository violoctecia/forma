import type { PlanEntry, Step, Wire, Work } from "./types.ts";
import { msg } from "./i18n/text.ts";

// Both the App Server and desktop rollouts feed this projection. Keep the
// state JSON-serializable so an incremental read can resume midway through it.
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const compacting = msg("Context compaction");
export function startCompaction(
  work: Work | undefined,
  id?: string,
  used?: number,
): Step | undefined {
  if (!work) return;
  const existing = work.steps.find(
    (s) =>
      s.kind === "compact" && ((id && s.id === id) || (s.status === "running" && (!s.id || !id))),
  );
  if (existing) {
    if (id) existing.id = id;
    return existing;
  }
  const row: Step = {
    kind: "compact",
    text: compacting,
    status: "running",
    count: 1,
  };
  if (id) row.id = id;
  if (count(used)) row.before = used;
  work.steps.push(row);
  return row;
}

export function endCompaction(
  work: Work | undefined,
  id?: string,
  status = "completed",
  used?: number,
) {
  if (!work) return;
  // Older servers also emit thread/compacted without an item ID. It can
  // arrive on either side of the terminal item for the same compaction.
  const last = work.steps.at(-1);
  if (
    last?.kind === "compact" &&
    last.status === "completed" &&
    status === "completed" &&
    (!id || !last.id)
  ) {
    if (id) last.id = id;
    return;
  }
  const step = startCompaction(work, id);
  if (step?.status !== "running") return;
  step.status =
    status === "completed"
      ? "completed"
      : ["interrupted", "cancelled", "canceled", "aborted"].includes(status)
        ? "interrupted"
        : "failed";
  step.failed = step.status === "failed";
  step.text = step.failed
    ? msg("Could not compact context")
    : step.status === "interrupted"
      ? msg("Context compaction stopped")
      : msg("Context compacted");
  if (step.status === "completed" && count(step.before) && count(used) && step.before !== used) {
    step.after = used;
  }
}

export function settleCodexWork(work: Work | undefined, status: string, used?: number) {
  if (!work) return;
  for (const row of work.steps) {
    if (row.kind === "compact" && row.status === "running")
      endCompaction(work, row.id, status, used);
    if (row.kind === "plan" && status !== "completed")
      for (const step of row.plan ?? []) if (step.status === "inProgress") step.status = "stopped";
  }
}

// Only public plan steps, never the raw input to an update_plan call.
export function updatePlan(work: Work | undefined, plan: Wire) {
  if (!work || !Array.isArray(plan)) return;
  const items: PlanEntry[] = plan
    .filter((s: Wire) => typeof s?.step === "string" && s.step.trim())
    .slice(0, 100)
    .map((s: Wire) => ({
      text: s.step.trim().slice(0, 2000),
      status:
        s.status === "completed"
          ? "completed"
          : ["inProgress", "in_progress"].includes(s.status)
            ? "inProgress"
            : "pending",
    }));
  const index = work.steps.findIndex((s) => s.kind === "plan");
  if (!items.length) {
    if (index >= 0) work.steps.splice(index, 1);
    return;
  }
  const row: Step = { kind: "plan", text: msg("Plan"), count: 1, plan: items };
  if (index < 0) work.steps.push(row);
  else work.steps[index] = row;
}

// These rows must not disappear in the generic "N actions" group.
export const standalone = (step: Step | null | undefined): boolean =>
  !!step &&
  ((step.failed && step.kind !== "browser") ||
    ["compact", "image", "note", "plan", "notice", "background", "summary", "patch"].includes(
      step.kind,
    ));
