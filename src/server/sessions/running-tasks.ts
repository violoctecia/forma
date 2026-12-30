import type { Task, TaskKind, Wire } from "../../shared/types.ts";
import type { Rpc } from "../codex/codex-spare.ts";
import { msg } from "../../shared/i18n/text.ts";

type NativeKind = Exclude<TaskKind, "waiting">;

export interface TaskRow {
  kind: NativeKind;
  id: string;
  label: string;
  startedAt?: number;
  seenAt?: number;
  // The call that launched it, and the run of a task that can start again.
  tool?: string;
  run?: string;
  itemId?: string;
  background?: boolean;
  paused?: boolean;
  pendingLaunch?: boolean;
}

// Transient, per-session inventory, separate from the ordered work log.
// Keep only native task keys, time and a category. Never forward command
// lines, paths, tool output, prompts or the raw contents of a status frame.
const valid = (id: unknown): id is string => typeof id === "string" && /^[\w.:-]{1,160}$/.test(id);
const normal = (name: unknown) =>
  typeof name === "string" ? name.replaceAll("_", "").toLowerCase() : "";

function label(kind: NativeKind, source: unknown, fallback?: string) {
  const hint = typeof source === "string" ? source.slice(0, 4096) : "";
  if (kind === "agent") {
    if (/^explore$/i.test(hint)) return msg("Explore the project");
    if (/^plan$/i.test(hint)) return msg("Planning");
    if (/^(code-)?review(er)?$/i.test(hint)) return msg("Code review");
    return fallback ?? msg("Subagent");
  }
  if (/\b(deploy(?:ment)?s?|rollout)\b|депло|разв[её]ртыв/iu.test(hint)) return msg("Deploy");
  if (/\b(gh\s+run|gh\s+pr\s+checks|github actions)\b/iu.test(hint)) return "GitHub Actions";
  if (/\b(tail -f|logs?|journalctl)\b|журнал|лог[аио]/iu.test(hint)) return msg("View logs");
  if (/\b(tests?|pytest|vitest|jest)\b|тест/iu.test(hint)) return msg("Tests");
  if (/\b(build|compile)\b|сборк/iu.test(hint)) return msg("Build");
  if (/\b(run dev|vite|dev server)\b|стенд/iu.test(hint)) return msg("Local server");
  return fallback ?? (kind === "monitor" ? msg("Monitor") : msg("Terminal"));
}

// Only a fixed label survives. The CLI may describe a polling loop as
// "wait" even though its command identifies the service being watched.
function shellHint(input: Wire) {
  return [input?.description, input?.command]
    .filter((value) => typeof value === "string")
    .map((value) => value.slice(0, 2047))
    .join("\n");
}

// Immutable snapshots make incremental reads and event-stream updates agree.
function put(
  rows: TaskRow[],
  kind: NativeKind,
  id: unknown,
  at?: number,
  hint?: unknown,
  extra?: Partial<TaskRow>,
): TaskRow[] {
  if (!valid(id)) return rows;
  const prev = rows.find((t) => t.kind === kind && t.id === id);
  const next: TaskRow = {
    ...prev,
    kind,
    id,
    label: hint || !prev ? label(kind, hint) : prev.label,
    startedAt: prev?.startedAt ?? at,
    ...extra,
  };
  if (!prev) return [...rows, next];
  return rows.map((t) => (t === prev ? next : t));
}
const drop = (rows: TaskRow[], kind: NativeKind, id: string) =>
  !rows.length || !id ? rows : rows.filter((t) => t.kind !== kind || t.id !== id);

export function visibleTasks(rows: TaskRow[] = []): Task[] {
  return rows
    .filter((t) => !t.paused && !t.pendingLaunch)
    .map(({ kind, id, label, startedAt }) => ({
      kind,
      label,
      startedAt,
      // Numeric Codex terminal handles disambiguate otherwise identical shells.
      ...(kind === "terminal" && /^\d{1,16}$/.test(id) ? { number: id } : {}),
    }));
}

export function codexItemTasks(
  rows: TaskRow[] = [],
  item: Wire,
  at: number,
  completed: boolean,
): TaskRow[] {
  const type = normal(item?.type);
  if (type === "commandexecution" && completed) {
    const id = item.processId ?? item.process_id;
    if (id) return drop(rows, "terminal", String(id));
    if (item.id) return rows.filter((t) => t.kind !== "terminal" || t.itemId !== item.id);
  }
  if (type === "subagentactivity") {
    const id = item.agentThreadId ?? item.agent_thread_id;
    if (["completed", "interrupted"].includes(item.kind)) return drop(rows, "agent", id);
    if (item.kind === "started") return put(rows, "agent", id, at);
  }
  if (type !== "collabagenttoolcall") return rows;
  const tool = normal(item.tool);
  const states = item.agentsStates ?? item.agents_states ?? {};
  const receivers = item.receiverThreadIds ?? item.receiver_thread_ids;
  for (const id of new Set([
    ...(Array.isArray(receivers) ? receivers : []),
    ...Object.keys(states),
  ])) {
    if (!valid(id)) continue;
    const status = normal(states[id]?.status ?? states[id]);
    if (
      ["completed", "interrupted", "errored", "shutdown", "notfound"].includes(status) ||
      (completed && item.status === "completed" && ["closeagent", "interruptagent"].includes(tool))
    )
      rows = drop(rows, "agent", id);
    else if (
      ["running", "pendinginit"].includes(status) ||
      (completed &&
        item.status === "completed" &&
        ["spawnagent", "resumeagent", "followuptask"].includes(tool))
    )
      rows = put(rows, "agent", id, at);
  }
  return rows;
}

// A separate Codex Desktop process owns its terminals. Its journal writes a
// standalone inventory; "exited" entries still awaiting collection are dead.
export function codexInventory(rows: TaskRow[] = [], payload: Wire): TaskRow[] {
  if (
    payload?.type !== "message" ||
    payload.role !== "developer" ||
    !Array.isArray(payload.content)
  )
    return rows;
  for (const block of payload.content) {
    if (block?.type !== "input_text" || typeof block.text !== "string") continue;
    const match = /^<command_sessions>([^<\r\n]*)<\/command_sessions>$/.exec(block.text.trim());
    if (!match) continue;
    const first = match[1].split("|", 1)[0].replaceAll("(in use)", "").trim();
    if (!/^(?:none|exited;.*|running(?:\s+\d{1,16})+)$/.test(first)) continue;
    const ids = first.startsWith("running ") ? first.split(/\s+/).slice(1) : [];
    rows = rows.filter((t) => t.kind !== "terminal" || ids.includes(t.id));
    for (const id of ids) rows = put(rows, "terminal", id);
  }
  return rows;
}

export async function listTerminals(rpc: Rpc, threadId: string) {
  const seen = new Set<string | undefined>(),
    list = new Map<string, Pick<TaskRow, "id" | "label" | "itemId">>();
  let cursor: string | undefined;
  do {
    if (seen.has(cursor)) throw Error(msg("Codex repeated a page of the terminals"));
    seen.add(cursor);
    const page = await rpc("thread/backgroundTerminals/list", { threadId, cursor });
    if (!Array.isArray(page?.data)) throw Error(msg("The list of terminals is unavailable"));
    for (const t of page.data) {
      if (!valid(t?.processId)) continue;
      list.set(t.processId, {
        id: t.processId,
        label: label("terminal", t.command),
        ...(valid(t.itemId) ? { itemId: t.itemId } : {}),
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  return [...list.values()];
}

// Ask the *writer's* App Server only while a command can be alive. Ignore a
// late page after completion; repeated stdin polls are not additional shells.
export function codexTasks(rpc: Rpc, publish: (tasks: Task[]) => void, interval = 1800) {
  let rows: TaskRow[] = [],
    timer: NodeJS.Timeout | undefined,
    generation = 0,
    closed = false,
    reading = false;
  const pending = new Map<string | undefined, number>();
  function update(next: TaskRow[]) {
    if (closed || rows === next) return;
    const before = visibleTasks(rows);
    rows = next;
    const tasks = visibleTasks(rows);
    if (JSON.stringify(before) !== JSON.stringify(tasks)) publish(tasks);
  }
  function schedule(threadId: string, delay: number) {
    if (closed || timer || reading || (!pending.size && !rows.some((t) => t.kind === "terminal")))
      return;
    timer = setTimeout(async () => {
      timer = undefined;
      const request = generation;
      reading = true;
      try {
        const terminals = await listTerminals(rpc, threadId);
        if (closed || generation !== request) return;
        const next = rows.filter((t) => t.kind !== "terminal");
        for (const t of terminals) {
          const old = rows.find((r) => r.kind === "terminal" && r.id === t.id);
          next.push({ kind: "terminal", ...t, startedAt: pending.get(t.itemId) ?? old?.startedAt });
        }
        update(next);
      } catch {
        // An older server may only send terminal interactions. A failed
        // optional status read must never interrupt the model's answer.
      } finally {
        reading = false;
        schedule(threadId, interval);
      }
    }, delay);
    timer.unref();
  }
  return {
    notify(method: string, p: Wire, threadId: string | undefined) {
      if (closed || !threadId || !p) return;
      if (p.threadId !== threadId) {
        if (method === "thread/status/changed" && ["idle", "systemError"].includes(p.status?.type))
          update(drop(rows, "agent", p.threadId));
        return;
      }
      if (method === "item/commandExecution/terminalInteraction") {
        update(
          put(rows, "terminal", p.processId, pending.get(p.itemId), undefined, {
            itemId: p.itemId,
          }),
        );
        schedule(threadId, interval);
        return;
      }
      if (!p.item || !["item/started", "item/completed"].includes(method)) return;
      const completed = method === "item/completed";
      if (p.item.type === "commandExecution") {
        if (completed) {
          generation++;
          pending.delete(p.item.id);
        } else if (p.item.id && !pending.has(p.item.id)) pending.set(p.item.id, Date.now());
      }
      update(codexItemTasks(rows, p.item, Date.now(), completed));
      if (!pending.size && !rows.some((t) => t.kind === "terminal")) {
        clearTimeout(timer);
        timer = undefined;
      } else schedule(threadId, Math.min(800, interval));
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}

function claudeKind(type: string): NativeKind | undefined {
  if (["local_agent", "remote_agent", "in_process_teammate", "subagent", "agent"].includes(type))
    return "agent";
  if (["local_bash", "shell", "bash"].includes(type)) return "terminal";
  if (["local_monitor", "monitor"].includes(type)) return "monitor";
}

// Agent/Task returns an ACK containing the real task id immediately when
// backgrounded. Replace the launch key instead of counting two agents.
function startClaude(rows: TaskRow[], task: Wire, at: number): TaskRow[] {
  const id = task.task_id,
    tool = task.tool_use_id;
  if (!valid(id)) return rows;
  const launch = valid(tool) ? rows.find((r) => r.tool === tool) : undefined;
  const prev = rows.find((r) => r.id === id) ?? launch;
  const kind =
    prev?.kind === "monitor" || launch?.kind === "monitor"
      ? "monitor"
      : claudeKind(task.task_type) || prev?.kind || (task.subagent_type ? "agent" : null);
  if (!kind || (prev?.run && task.run_id && prev.run > task.run_id)) return rows;
  const nextRun = task.run_id && prev?.run && task.run_id !== prev.run;
  const hint = kind === "agent" ? task.subagent_type : task.description;
  const previousLabel =
    launch?.kind === kind ? launch.label : prev?.kind === kind ? prev.label : undefined;
  const next: TaskRow = {
    id,
    kind,
    label: label(kind, hint, previousLabel),
    startedAt: nextRun || prev?.pendingLaunch ? at : (prev?.startedAt ?? at),
    seenAt: at,
    tool: valid(tool) ? tool : prev?.tool,
    run: valid(task.run_id) ? task.run_id : prev?.run,
    background: task.is_backgrounded ?? prev?.background ?? true,
    paused: nextRun ? false : prev?.paused,
  };
  return [...rows.filter((r) => r !== prev && r.id !== id && (!tool || r.id !== tool)), next];
}

function endClaude(rows: TaskRow[], id: unknown, run?: string): TaskRow[] {
  if (!valid(id)) return rows;
  return rows.filter((t) => (t.id !== id && t.tool !== id) || (run && t.run && run !== t.run));
}

function endFromNotification(rows: TaskRow[], text: unknown, run?: string): TaskRow[] {
  if (typeof text !== "string" || !/^\s*<task-notification>/.test(text)) return rows;
  const id = /<task-id>([\w.:-]+)<\/task-id>/.exec(text)?.[1];
  return /<status>(completed|failed|stopped|killed)<\/status>/.test(text)
    ? endClaude(rows, id, run)
    : rows;
}

// The SDK and the CLI journal expose different signals for the same events.
// Do not interpret pasted XML, ordinary shell output or quoted text as status.
export function claudeTasks(rows: TaskRow[] = [], row: Wire, at = Date.now()): TaskRow[] {
  if (!row || row.isSidechain) return rows;
  if (row.type === "system") {
    if (row.subtype === "background_tasks_changed" && Array.isArray(row.tasks)) {
      const live = new Set<string>();
      for (const task of row.tasks) {
        if (!valid(task?.task_id)) continue;
        live.add(task.task_id);
        rows = startClaude(rows, { ...task, is_backgrounded: true }, at);
      }
      // The roster omits tool_use_id. Keep unconfirmed launch keys private
      // until the matching task_started or tool_result names the real id.
      return rows.filter((t) => t.pendingLaunch || !t.background || live.has(t.id));
    }
    if (row.subtype === "task_started") return startClaude(rows, row, at);
    if (row.subtype === "task_notification") return endClaude(rows, row.task_id, row.run_id);
    if (row.subtype === "task_updated" && row.patch) {
      const { status, is_backgrounded } = row.patch;
      if (["completed", "failed", "killed", "stopped"].includes(status))
        return endClaude(rows, row.task_id, row.run_id);
      return rows.map((t) => {
        if (t.id !== row.task_id || (t.run && row.run_id && row.run_id !== t.run)) return t;
        return {
          ...t,
          seenAt: at,
          background: is_backgrounded ?? t.background,
          paused: status ? status === "paused" : t.paused,
        };
      });
    }
    // A late task_progress must never resurrect a completed task.
    return rows;
  }
  const a = row.attachment;
  // During a turn the CLI can deliver completion as a queued attachment.
  if (
    row.type === "attachment" &&
    a?.type === "queued_command" &&
    a.commandMode === "task-notification" &&
    a.origin?.kind === "task-notification"
  ) {
    return endFromNotification(rows, a.prompt, a.runId);
  }
  if (row.type === "attachment" && a?.type === "task_status") {
    if (["running", "pending"].includes(a.status))
      return startClaude(
        rows,
        {
          task_id: a.taskId,
          task_type: a.taskType,
          description: a.description,
          is_backgrounded: true,
        },
        at,
      );
    if (["completed", "failed", "stopped", "killed"].includes(a.status))
      return endClaude(rows, a.taskId);
  }
  if (row.type !== "user" && row.type !== "assistant") return rows;
  const content = row.message?.content;
  const blocks = Array.isArray(content) ? content : [];
  if (row.type === "user" && row.origin?.kind === "peer" && row.origin.handback === true)
    return endClaude(rows, row.origin.senderTaskId);
  if (row.type === "user" && (row.origin?.kind === "task-notification" || row.isMeta)) {
    const text =
      typeof content === "string" ? content : blocks.find((b: Wire) => b?.type === "text")?.text;
    rows = endFromNotification(rows, text, row.origin?.runId);
  }
  for (const b of blocks) {
    if (row.type === "assistant" && b?.type === "tool_use" && valid(b.id)) {
      if (
        ["Task", "Agent"].includes(b.name) ||
        b.name === "Monitor" ||
        (b.name === "Bash" && b.input?.run_in_background === true)
      ) {
        const kind = b.name === "Monitor" ? "monitor" : b.name === "Bash" ? "terminal" : "agent";
        if (!rows.some((t) => t.tool === b.id))
          rows = put(
            rows,
            kind,
            b.id,
            at,
            kind === "agent" ? b.input?.subagent_type : shellHint(b.input),
            {
              tool: b.id,
              // A tool request can still be waiting on a permission dialog.
              pendingLaunch: kind !== "agent" || b.input?.run_in_background === true,
              background: kind !== "agent" || b.input?.run_in_background === true,
              seenAt: at,
            },
          );
      }
    }
    if (row.type !== "user" || b?.type !== "tool_result" || !valid(b.tool_use_id)) continue;
    const tool = b.tool_use_id;
    const prev = rows.find((t) => t.tool === tool);
    const result = row.toolUseResult ?? row.tool_use_result;
    const agent =
      result?.isAsync === true || ["async_launched", "remote_launched"].includes(result?.status);
    // MonitorOutput uses taskId; BashOutput uses backgroundTaskId. A Monitor
    // can be reported as local_bash in the SDK roster before the ACK arrives.
    const monitor = prev?.kind === "monitor" || Number.isFinite(result?.timeoutMs);
    const id =
      result?.backgroundTaskId ??
      (agent ? (result?.agentId ?? result?.taskId) : monitor ? result?.taskId : undefined);
    if (b.is_error) rows = endClaude(rows, tool);
    else if (valid(id))
      rows = startClaude(
        rows,
        {
          task_id: id,
          tool_use_id: tool,
          task_type: agent ? "local_agent" : monitor ? "monitor" : "local_bash",
          is_backgrounded: true,
        },
        at,
      );
    else if (prev && (!prev.background || prev.id === tool)) rows = endClaude(rows, tool);
    // TaskStopOutput has no status field. Only a successful tool result ends it.
    if (
      !b.is_error &&
      (["stopped", "killed"].includes(result?.status) ||
        (valid(result?.task_id) && result.task_type && typeof result.message === "string"))
    )
      rows = endClaude(rows, result.taskId ?? result.task_id);
  }
  return rows;
}

// Claude Code announces Monitor as local_bash in the roster, then links it to
// its tool call in task_started. Coalesce that pair without delaying unrelated
// updates. A roster-only CLI still gets a bounded fallback.
export function claudeTaskStream(publish: (tasks: Task[]) => void) {
  let rows: TaskRow[] = [],
    sent = "[]",
    timer: NodeJS.Timeout | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const tasks = visibleTasks(rows);
    const key = JSON.stringify(tasks);
    if (key === sent) return;
    sent = key;
    publish(tasks);
  }
  return {
    notify(row: Wire) {
      const next = claudeTasks(rows, row);
      if (rows === next) return;
      rows = next;
      if (
        rows.some((t) => t.pendingLaunch && t.kind === "monitor") &&
        rows.some((t) => t.kind === "terminal" && !t.tool)
      ) {
        timer ??= setTimeout(flush, 50);
      } else flush();
    },
    close() {
      clearTimeout(timer);
    },
  };
}
