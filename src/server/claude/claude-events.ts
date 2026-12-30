import type { Step, Wire } from "../../shared/types.ts";
import { msg } from "../../shared/i18n/text.ts";

export interface Hunk {
  oldStart: number;
  newStart: number;
  lines: string[];
}
export interface FilePatch {
  text: string;
  added: number;
  removed: number;
  hunks: Hunk[];
}

// CLI public updates only. Never fall back to unrestricted thinking blocks.
export function publicUpdate(row: Wire): Step | undefined {
  if (
    row.type !== "assistant" ||
    row.thinkingDisplay !== "updates" ||
    row.staysIfReplyIsCut !== true ||
    !Array.isArray(row.message?.content)
  )
    return;
  const text = row.message.content
    .filter((b: Wire) => b.type === "thinking" && typeof b.thinking === "string")
    .map((b: Wire) => b.thinking.trim())
    .join("\n");
  if (text && text.length <= 4096) return { kind: "summary", text };
}

export function taskEvent(row: Wire): Step | undefined {
  let status;
  if (row.type === "system" && row.subtype === "task_notification") status = row.status;
  else {
    const a = row.attachment;
    const source =
      row.type === "attachment" &&
      a?.type === "queued_command" &&
      a.commandMode === "task-notification"
        ? a
        : row.type === "user"
          ? row
          : null;
    if (source?.origin?.kind !== "task-notification") return;
    const body = source.prompt ?? source.message?.content;
    const text = Array.isArray(body) ? body.find((b: Wire) => b.type === "text")?.text : body;
    if (typeof text !== "string" || !/^\s*<task-notification>/.test(text)) return;
    status = /<status>(\w+)<\/status>/.exec(text)?.[1];
  }
  const text = new Map([
    ["completed", msg("Background task completed")],
    ["failed", msg("Background task failed")],
    ["stopped", msg("Background task stopped")],
    ["killed", msg("Background task interrupted")],
  ]).get(status);
  if (text) return { kind: "background", text, failed: status === "failed", status };
}

// Extract only structured hunks. Do not interpret stdout as a patch.
export function patches(result: Wire): FilePatch[] {
  if (!result) return [];
  const files = result.bashEditDiff?.files ?? [
    { filePath: result.filePath, hunks: result.structuredPatch },
  ];
  if (!Array.isArray(files)) return [];
  const changes: FilePatch[] = [];
  for (const file of files) {
    if (typeof file?.filePath !== "string" || !Array.isArray(file.hunks)) continue;
    const hunks: Hunk[] = [];
    let added = 0,
      removed = 0;
    for (const h of file.hunks) {
      if (
        !Number.isSafeInteger(h?.oldStart) ||
        !Number.isSafeInteger(h.newStart) ||
        !Array.isArray(h.lines) ||
        !h.lines.every((line: unknown) => typeof line === "string")
      )
        continue;
      for (const line of h.lines) {
        if (line.startsWith("+")) added++;
        if (line.startsWith("-")) removed++;
      }
      hunks.push({ oldStart: h.oldStart, newStart: h.newStart, lines: h.lines });
    }
    if (added || removed)
      changes.push({ text: file.filePath.split("/").slice(-3).join("/"), added, removed, hunks });
  }
  return changes;
}

export function patchSteps(result: Wire, id: string): Step[] {
  return patches(result).map(({ hunks, ...file }, index) => ({
    kind: "patch",
    ...file,
    record: id,
    index,
  }));
}
