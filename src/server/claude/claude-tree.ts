// Retain topology even for invisible events. Tool arguments, tool results,
// thinking and binary attachments must never enter the cache.
import { publicUpdate, taskEvent, patchSteps } from "./claude-events.ts";
import { beginWork, claudeStep, commentary, finishWork, append } from "../sessions/work-log.ts";
import { claudeActivity } from "../sessions/activity.ts";
import { countClaudeOutput } from "../sessions/turn-meter.ts";
import { startCompaction, endCompaction } from "../../shared/codex-progress.ts";
import { asksPerson, toolStart, toolEnd, toolsAway, openStep } from "../sessions/open-steps.ts";
import type { OpenStep } from "../sessions/open-steps.ts";
import type { LiveWork, Message, Step, Usage, Wire } from "../../shared/types.ts";
import { localize, msg } from "../../shared/i18n/text.ts";

// One journal entry, kept in the cache. An entry without a role is invisible.
export interface TreeNode {
  id: string;
  parent?: string | null;
  at?: string;
  entry?: string;
  compact?: boolean;
  trigger?: "manual" | "auto";
  before?: number;
  after?: number;
  background?: Step;
  interrupt?: boolean;
  // A tool result: the calls it closes and the patches with their place in the file.
  result?: boolean;
  results?: string[];
  changes?: Step[];
  locator?: { start: number; size: number };
  role?: Message["role"];
  text?: string;
  images?: number;
  fresh?: boolean;
  update?: Step;
  model?: string;
  effort?: string;
  messageId?: string;
  stop?: string;
  usage?: Usage;
  activity?: string;
  steps?: Step[];
  // Ids of the tool calls and whether each one is a command.
  calls?: [id: string, name: string][];
}
// A leaf of the journal tree that has its own public exchange.
export interface Branch {
  id: string;
  at?: string;
  source: "CLI" | "SDK" | "Claude";
}
interface Rendered {
  messages: Message[];
  usage?: Usage;
  work?: LiveWork;
  active?: string | null;
  progress?: Message | null;
  activity?: string;
  // The turn is over, but its last message had no text.
  ended?: boolean;
}
export interface ClaudeView extends Rendered {
  step?: OpenStep;
  branches: Branch[];
  branch?: string;
}

export function collectClaude(
  state: { nodes?: TreeNode[] },
  r: Wire,
  source: { uid: string },
  blocks: (content: unknown) => string,
  start: number,
  size: number,
) {
  if (
    (r.sessionId && r.sessionId !== source.uid) ||
    r.isSidechain ||
    !r.uuid ||
    !["user", "assistant", "attachment", "system", "progress"].includes(r.type)
  )
    return;
  const nodes = (state.nodes ??= []);
  const prev = nodes.at(-1);
  // Legacy flat logs had no parent field. Compactions can also point to a
  // preserved descendant, so only follow links to earlier nodes.
  const parent =
    r.parentUuid ?? r.logicalParentUuid ?? (r.parentUuid === undefined ? prev?.id : null);
  const node: TreeNode = { id: r.uuid, parent, at: r.timestamp, entry: r.entrypoint };
  if (r.subtype === "compact_boundary") {
    node.compact = true;
    const meta = r.compactMetadata;
    if (meta?.trigger === "manual" || meta?.trigger === "auto") {
      node.trigger = meta.trigger;
      if (Number.isSafeInteger(meta.preTokens)) node.before = meta.preTokens;
      if (Number.isSafeInteger(meta.postTokens) && meta.postTokens > 0)
        node.after = meta.postTokens;
    }
  }
  nodes.push(node);
  const background = taskEvent(r);
  if (background) {
    node.background = background;
    return;
  }
  const m = r.message;
  if (
    !m ||
    m.role !== r.type ||
    r.isMeta ||
    r.isCompactSummary ||
    !["user", "assistant"].includes(r.type)
  )
    return;
  const content: Wire[] = Array.isArray(m.content) ? m.content : [];
  const text = blocks(m.content);
  if (r.type === "user") {
    if (
      r.toolUseResult ||
      r.sourceToolAssistantUUID ||
      content.some((b) => b.type === "tool_result")
    ) {
      node.result = true;
      node.results = content.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
      const changes = patchSteps(r.toolUseResult, r.uuid);
      if (changes.length) {
        node.changes = changes;
        node.locator = { start, size };
      }
      return;
    }
    if (
      r.isVisibleInTranscriptOnly ||
      r.origin?.kind === "system" ||
      /^\s*<(?:system-reminder|local-command|command-name|task-notification|teammate-message|bash-stdout|bash-stderr|command-message)/.test(
        text,
      )
    )
      return;
    if (/^\[Request interrupted by user(?: for tool use)?\]$/.test(text.trim())) {
      node.interrupt = true;
      return;
    }
    const images = content.filter((b) => b.type === "image").length;
    if (!text.trim() && !images) return;
    Object.assign(node, {
      role: "user",
      text: text || msg("Image"),
      images: images || undefined,
      // Queued and system messages join a running turn, they don't interrupt it.
      fresh: ["typed", "sdk", "suggestion_accepted"].includes(r.promptSource) || undefined,
    });
    return;
  }
  if (m.model === "<synthetic>" && !r.isApiErrorMessage) return;
  node.role = "assistant";
  node.update = publicUpdate(r);
  node.text = text;
  node.model = m.model === "<synthetic>" ? undefined : m.model;
  node.effort = typeof r.effort === "string" ? r.effort : undefined;
  node.messageId = m.id;
  node.stop = r.isApiErrorMessage ? "error" : m.stop_reason;
  if (m.usage) {
    const u = m.usage,
      cached = u.cache_read_input_tokens || 0;
    const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + cached;
    node.usage = {
      input,
      cached,
      output: u.output_tokens,
      used: input + (u.output_tokens || 0),
    };
  }
  const work = beginWork(r.timestamp);
  for (const block of content) {
    claudeStep(work, block);
    node.activity = claudeActivity(block);
  }
  if (work.steps.length) node.steps = work.steps;
  const calls = content.filter((b) => b.type === "tool_use" && b.id && !asksPerson(b.name));
  if (calls.length) node.calls = calls.map((b) => [b.id, b.name === "Bash" ? "Bash" : ""]);
}

const notice = (text: string, failed = false): Step => ({ kind: "notice", text, failed, count: 1 });
export const wasCut = msg("Answer interrupted");
export const brokeOff = msg("Answer cut off");
export function cutNotice(reason?: string) {
  // Forma kept this reason in Russian before it spoke two languages.
  if (reason === brokeOff || reason === localize("ru", brokeOff)) return notice(brokeOff, true);
  if (reason === "stopped") return notice(msg("Answer stopped"));
  if (reason === "closed") return notice(msg("Answer interrupted. Forma was closed or restarted"));
  if (reason === "error") return notice(msg("Answer interrupted by an error"), true);
  return reason ? notice(msg("Answer interrupted. {reason}", { reason }), true) : notice(wasCut);
}

// Parallel results sit on sibling branches, so read the journal in file order.
function awaited(nodes: TreeNode[], since: string) {
  const work: Pick<LiveWork, "open"> = {};
  let reply: string | undefined;
  for (const n of nodes.slice(nodes.findLastIndex((n) => n.id === since) + 1)) {
    if (n.role === "assistant" && n.messageId !== reply) {
      reply = n.messageId;
      toolsAway(work);
    }
    for (const [id, name] of n.calls || []) toolStart(work, id, name, Date.parse(n.at!));
    for (const id of n.results || []) toolEnd(work, id);
  }
  return openStep(work);
}

function render(path: TreeNode[], partial: boolean) {
  const out: Rendered = { messages: [] };
  let lastUser: string | undefined, lastTime: string | undefined;
  function finish(at?: string, cut?: string | false | 0) {
    if (cut && out.work) out.work.steps.push(notice(cut));
    const work = finishWork(out.work, at);
    if (work?.steps.length) {
      out.messages.push({
        role: "assistant",
        id: "work-" + lastUser,
        turnId: lastUser,
        text: "",
        workOnly: true,
        work,
      });
    }
    delete out.work;
    out.active = out.progress = null;
    delete out.activity;
  }
  for (const n of path) {
    if (n.compact && n.trigger) {
      const work = out.work || beginWork(n.at);
      startCompaction(work, n.id, n.before ?? out.usage?.used);
      endCompaction(work, n.id, "completed", n.after);
      // The pre-compaction token count is stale even when the CLI omits
      // the new count. The next usage event fills it back in.
      out.usage = n.after ? { used: n.after } : undefined;
      if (!out.work) {
        out.messages.push({
          role: "assistant",
          id: n.id,
          text: "",
          workOnly: true,
          turnId: n.id,
          work: finishWork(work, n.at),
        });
      }
      continue;
    }
    if (n.interrupt) {
      finish(n.at, msg("Answer stopped"));
      continue;
    }
    if (n.background) {
      if (!out.work) {
        lastUser = out.active = n.id;
        out.work = beginWork(n.at);
      }
      out.work.steps.push(n.background);
      out.activity = msg("Checking the background task result");
      continue;
    }
    if (n.result && out.work) {
      out.activity = msg("Reviewing the result");
      if (n.changes) out.work.steps.push(...n.changes);
    }
    if (!n.role) continue;
    lastTime = n.at;
    const row: Message = {
      role: n.role,
      id: n.id,
      text: n.text!,
      receivedAt: n.at,
      images: n.images,
      model: n.model,
      effort: n.effort,
      turnId: lastUser,
    };
    if (n.role === "user") {
      if (out.work) finish(n.at, n.fresh && out.work.steps.length && !out.ended && wasCut);
      delete out.ended;
      row.turnId = lastUser = out.active = n.id;
      out.work = beginWork(n.at);
      out.messages.push(row);
      continue;
    }
    if (n.usage) {
      out.usage = n.usage;
      countClaudeOutput(out.work, n.messageId || n.id, {
        output_tokens: n.usage.output,
      });
    }
    if (out.work) {
      out.activity = n.activity;
      if (n.update) out.work.steps.push(n.update);
      if (n.stop === "tool_use") commentary(out.work, n.text);
      for (const step of n.steps || [])
        for (let i = 0; i < step.count!; i++)
          append(out.work, step.kind, step.text, step.failed, step.description);
      if (n.stop === "tool_use") {
        if (n.text!.trim()) out.progress = row;
        continue;
      }
    }
    if (["end_turn", "max_tokens", "stop_sequence", "refusal", "error"].includes(n.stop!)) {
      if (!n.text!.trim()) {
        out.ended = true;
        continue;
      }
      row.work = finishWork(out.work, n.at);
      delete out.work;
      out.active = out.progress = null;
      delete out.activity;
    }
    if (n.text!.trim()) out.messages.push(row);
  }
  if (partial && out.work) finish(lastTime);
  return out;
}

export function claudeView(nodes: TreeNode[], selected?: string): ClaudeView {
  const byId = new Map<string | null | undefined, TreeNode>(),
    parents = new Set<string>();
  let previous: TreeNode | undefined;
  for (const node of nodes) {
    if (byId.has(node.id)) continue;
    const parent = byId.get(node.parent) || (node.compact ? previous : undefined);
    if (parent) parents.add(parent.id);
    byId.set(node.id, { ...node, parent: parent?.id });
    previous = byId.get(node.id);
  }
  // Parallel tool results also form leaves. Only expose a separate branch
  // when it adds a public exchange beyond its common ancestor.
  const seen = new Set<string>(),
    branches: Branch[] = [];
  let current: TreeNode | undefined;
  for (let leaf of [...byId.values()].reverse()) {
    if (parents.has(leaf.id)) continue;
    const path: TreeNode[] = [];
    for (let n: TreeNode | undefined = leaf; n && !seen.has(n.id); n = byId.get(n.parent)) {
      seen.add(n.id);
      path.push(n);
    }
    const last = path.find(
      (n) => n.background || n.update || n.changes || (n.role && n.text?.trim()),
    );
    if (!last) continue;
    const id = leaf.id;
    if (!branches.length || id === selected) current = leaf;
    branches.push({
      id,
      at: last.at,
      source: last.entry === "cli" ? "CLI" : last.entry === "sdk-ts" ? "SDK" : "Claude",
    });
  }
  const path: TreeNode[] = [];
  for (let n = current; n; n = byId.get(n.parent)) path.push(n);
  const branch =
    selected && current?.id === selected && branches[0]?.id !== selected ? selected : undefined;
  const view: Rendered & { step?: OpenStep } = render(path.reverse(), !!branch);
  if (view.active) view.step = awaited(nodes, view.active);
  return { ...view, branches, branch };
}
