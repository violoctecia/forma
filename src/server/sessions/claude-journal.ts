import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { patches } from "../claude/claude-events.ts";
import { collectClaude } from "../claude/claude-tree.ts";
import { blocks, label } from "./journal.ts";
import { claudeTasks } from "./running-tasks.ts";
import type { Wire } from "../../shared/types.ts";
import type { Hunk } from "../claude/claude-events.ts";
import type { TreeNode } from "../claude/claude-tree.ts";
import type { ScanState, Source } from "./journal.ts";

export function claudeRecord(
  state: ScanState,
  r: Wire,
  source: Source,
  start: number,
  size: number,
) {
  if ((r.sessionId && r.sessionId !== source.uid) || r.isSidechain) return;
  // A task completion may be an invisible sibling of the active message,
  // not its parent. Follow the session's event order independently of the tree.
  state.tasks = claudeTasks(state.tasks, r, Date.parse(r.timestamp));
  if (r.type === "custom-title") {
    state.title = label(r.customTitle);
    return;
  }
  if (r.type === "ai-title" && !state.title) state.title = label(r.aiTitle);
  if (
    !state.cwd &&
    r.message &&
    typeof r.cwd === "string" &&
    isAbsolute(r.cwd) &&
    r.cwd.replace(/[^a-zA-Z0-9]/g, "-") === source.folder
  )
    state.cwd = r.cwd;
  collectClaude(state, r, source, blocks, start, size);
}

// Read one patch of a file edit back from its place in the journal.
export async function readPatch(
  source: Source,
  locator: NonNullable<TreeNode["locator"]>,
  record: string,
  index: number,
): Promise<Hunk[] | undefined> {
  const { start, size } = locator;
  if (size > 16 * 1024 * 1024) return;
  const handle = await open(source.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = Buffer.alloc(size);
    if ((await handle.read(bytes, 0, size, start)).bytesRead !== size) return;
    const r = JSON.parse(bytes.toString());
    if (r.uuid !== record || r.isSidechain || (r.sessionId && r.sessionId !== source.uid)) return;
    return patches(r.toolUseResult)[index]?.hunks;
  } finally {
    await handle.close();
  }
}
