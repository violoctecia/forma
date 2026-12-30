import { endCompaction, standalone } from "../../shared/codex-progress.ts";
import {
  actionDescription,
  commandLabel,
  runCommand,
  browserCall,
  browserLabel,
  summaryTitle,
} from "./activity.ts";
import { stripVTControlCharacters } from "node:util";
import type { LiveWork, Wire, Work } from "../../shared/types.ts";
import { isMsg, msg, msgCount } from "../../shared/i18n/text.ts";

// Store only public progress messages and allowlisted action descriptions.
// Neither tool input/output nor reasoning belongs in the transcript.
export function beginWork(timestamp?: string): LiveWork {
  return { start: Date.parse(timestamp ?? ""), steps: [] };
}

export function append(
  work: Work | undefined,
  kind: string,
  text: string | undefined,
  failed = false,
  description?: string,
) {
  if (!work || !text) return;
  const last = work.steps.at(-1);
  if (
    kind !== "note" &&
    !last?.browserDone &&
    last?.kind === kind &&
    last.text === text &&
    last.description === description &&
    last.failed === failed
  )
    last.count = (last.count ?? 0) + 1;
  else work.steps.push({ kind, text, failed, count: 1, ...(description && { description }) });
}

export function commentary(work: Work | undefined, text: unknown): undefined {
  if (typeof text === "string") append(work, "note", text.trim());
}

export function codexCommentary(work: LiveWork | undefined, text: unknown): string | undefined {
  if (work) delete work.pendingHeading;
  const title = browserLabel(text);
  if (!title) return commentary(work, text);
  if (!work) return title;
  const last = work.steps.at(-1);
  if (last?.kind === "browser" && !last.browserDone) {
    last.heading = title;
    last.browserDone = true;
  } else {
    // A resumed transcript can contain the boundary without the MCP calls.
    work.steps.push({ kind: "browser", text: title, browserDone: true, count: 1 });
  }
  return title;
}

// A Codex proposed plan is public Markdown, distinct from turn/plan/updated
// (the checklist). A standalone plan is the answer and can be quoted/copied.
export function takeProposal(work: LiveWork | undefined, answerText?: string) {
  const proposal = work?.proposal;
  if (!proposal) return;
  delete work.proposal;
  if (!answerText) return proposal;
  if (answerText.trim() !== proposal.text.trim()) commentary(work, proposal.text);
}

// Foreign text to show: without colors and not too long.
export const publicText = (text: string) => stripVTControlCharacters(text).trim().slice(0, 2000);

// Only explicit, user-facing warnings. Do not pass through hook context,
// commands, environment, paths, or tool output.
export function codexNotice(work: Work | undefined, message: unknown, failed = false) {
  if (!work || typeof message !== "string") return;
  const text = isMsg(message) ? message : publicText(message);
  if (text) append(work, "notice", text, failed);
}

export function codexHook(work: Work | undefined, hook: Wire) {
  if (!Array.isArray(hook?.entries)) return;
  for (const entry of hook.entries) {
    if (entry?.kind === "warning") codexNotice(work, entry.text);
    if (entry?.kind === "stop" && hook.status === "stopped") codexNotice(work, entry.text, true);
  }
}

function changeLabel(changes: Wire) {
  const paths = Array.isArray(changes)
    ? changes.map((c: Wire) => c?.path)
    : Object.keys(changes ?? {});
  if (paths.length === 1) {
    const name = String(paths[0]).split(/[\\/]/).at(-1)!;
    if (/^[\w-][\w.-]{0,70}\.(?:[cm]?[jt]sx?|css|html|vue|py|go|rs|md)$/i.test(name))
      return msg("Edit {name}", { name });
  }
  return paths.length ? msgCount("edits", paths.length) : msg("Edit files");
}

export function codexStep(work: LiveWork | undefined, item: Wire): void {
  if (!work) return;
  const failed =
    ["failed", "declined", "error", "denied", "cancelled", "interrupted"].includes(item.status) ||
    item.result?.isError === true;
  const pending = work.pendingHeading;
  delete work.pendingHeading;
  const step = (kind: string, text: string) =>
    append(
      work,
      kind,
      text,
      failed,
      actionDescription(item) ?? (kind === "command" && text === runCommand ? pending : undefined),
    );
  switch (item.type?.toLowerCase()) {
    case "reasoning": {
      const heading = summaryTitle((item.summary_text ?? item.summary)?.at(-1));
      const last = work.steps.at(-1);
      if (heading) work.pendingHeading = heading;
      if (heading && last && !last.browserDone && !standalone(last)) last.heading = heading;
      break;
    }
    case "agentmessage":
      if (item.phase === "commentary") codexCommentary(work, item.text);
      break;
    case "commandexecution": {
      const actions = item.parsed_cmd ?? item.commandActions ?? [];
      if (actions.some((a: Wire) => a.type === "search"))
        return step("search", msg("Search the project"));
      if (actions.some((a: Wire) => a.type === "read")) return step("read", msg("Read files"));
      if (actions.some((a: Wire) => ["list_files", "listFiles"].includes(a.type)))
        return step("read", msg("View a folder"));
      const command = Array.isArray(item.command) ? item.command.at(-1) : item.command;
      return step("command", commandLabel(command));
    }
    case "filechange":
      return step("edit", changeLabel(item.changes));
    case "extension":
      if (item.kind === "web.search") return step("web", msg("Search the web"));
      if (item.kind === "clock.sleep") return step("wait", msg("Wait"));
      break;
    case "websearch":
      return step("web", msg("Search the web"));
    case "imageview":
      return step("image", msg("View an image"));
    case "imagegeneration":
      return step("generate", msg("Create an image"));
    case "sleep":
      return step("wait", msg("Wait"));
    case "subagentactivity":
    case "collabagenttoolcall":
      return step("agent", msg("Use a subagent"));
    case "enteredreviewmode":
      return step("review", msg("Review changes"));
    case "plan":
      if (typeof item.text === "string" && item.text.trim()) {
        if (work.proposal && work.proposal.id !== item.id) commentary(work, work.proposal.text);
        work.proposal = { id: item.id, text: item.text };
      }
      break;
    case "dynamictoolcall":
    case "mcptoolcall":
      if (browserCall(item)) return step("browser", msg("Use the browser"));
      return step("tool", msg("Use a tool"));
    case "contextcompaction":
      return endCompaction(work, item.id, item.status);
  }
}

export function claudeStep(work: Work | undefined, block: Wire): void {
  if (!work || block.type !== "tool_use") return;
  const step = (kind: string, text: string) =>
    append(work, kind, text, false, actionDescription(block));
  switch (block.name) {
    case "Read":
      return step("read", msg("Read a file"));
    case "Grep":
    case "Glob":
      return step("search", msg("Search the project"));
    case "Edit":
    case "Write":
      return step("edit", msg("Edit a file"));
    case "Bash":
      if (/^\s*cat\s+[^;&|<>\n]+$/.test(block.input?.command || ""))
        return step("read", msg("Read a file"));
      return step("command", commandLabel(block.input?.command));
    case "Task":
    case "Agent":
      return step("agent", msg("Use a subagent"));
    case "Monitor":
      return step("monitor", msg("Monitor"));
    case "WebSearch":
      return step("web", msg("Search the web"));
    case "WebFetch":
      return step("web", msg("Read a web page"));
    default:
      return step("tool", msg("Use a tool"));
  }
}

export function finishWork(
  work: LiveWork | undefined,
  timestamp?: string,
  durationMs?: number,
): Work | undefined {
  if (!work || (!work.steps.length && !work.output)) return;
  const ms =
    durationMs ?? (Number.isFinite(work.start) ? Date.parse(timestamp ?? "") - work.start : NaN);
  const { beforeAnswer = NaN } = work;
  return {
    steps: work.steps,
    output: work.output,
    durationMs:
      beforeAnswer > work.start && work.start > 0 && beforeAnswer - work.start <= ms
        ? Math.floor((beforeAnswer - work.start) / 1000) * 1000
        : Number.isFinite(ms) && ms >= 0
          ? ms
          : undefined,
  };
}

export function turnWork(turn: Wire) {
  const work = beginWork();
  for (const item of turn.items ?? []) codexStep(work, item);
  return finishWork(work, undefined, turn.durationMs);
}
