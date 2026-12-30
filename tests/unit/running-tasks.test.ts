import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { sessionIndex } from "../../src/server/sessions/session-index.ts";
import {
  claudeTasks,
  claudeTaskStream,
  codexItemTasks,
  codexTasks,
  listTerminals,
  visibleTasks,
  type TaskRow,
} from "../../src/server/sessions/running-tasks.ts";
import type { Task, TaskKind, Wire } from "../../src/shared/types.ts";
import { russian, says } from "./russian.ts";

test("Codex: collab operations describe child lifetimes, not one new agent per operation", () => {
  const item = {
    type: "collabAgentToolCall",
    status: "completed",
    tool: "spawnAgent",
    receiverThreadIds: ["a"],
  };
  let rows = codexItemTasks([], item, 10, true);
  assert.equal(rows.length, 1);
  rows = codexItemTasks(
    rows,
    { type: "subAgentActivity", agentThreadId: "a", kind: "started" },
    12,
    true,
  );
  rows = codexItemTasks(
    rows,
    {
      ...item,
      tool: "wait",
      agentsStates: {
        a: { status: "running", message: "private" },
        b: { status: "pendingInit" },
      },
    },
    13,
    true,
  );
  assert.deepEqual(
    rows.map((r) => r.startedAt),
    [10, 13],
  );
  rows = codexItemTasks(rows, { ...item, tool: "closeAgent" }, 14, true);
  assert.deepEqual(
    rows.map((t) => t.id),
    ["b"],
  );
  rows = codexItemTasks(
    rows,
    { ...item, tool: "wait", agentsStates: { b: { status: "errored" } } },
    15,
    true,
  );
  assert.deepEqual(rows, []);
  assert.deepEqual(codexItemTasks(rows, { ...item, status: "failed" }, 16, true), []);
});

test("Codex: paginate and deduplicate terminal handles, discard command text, reject a stuck cursor", async () => {
  const result = await listTerminals(async (method, params) => {
    assert.equal(method, "thread/backgroundTerminals/list");
    assert.equal(params.threadId, "parent");
    return params.cursor
      ? {
          data: [
            { processId: "321", command: "gh run watch secret" },
            { processId: "123", command: "npm test secret" },
          ],
        }
      : { data: [{ processId: "123", command: "npm test secret" }], nextCursor: "more" };
  }, "parent");
  assert.deepEqual(russian(result), [
    { id: "123", label: "Тесты" },
    { id: "321", label: "GitHub Actions" },
  ]);
  await assert.rejects(
    listTerminals(async () => ({ data: [], nextCursor: "more" }), "parent"),
    says(/Повтор/),
  );
});

test("Codex: a late RPC cannot bring back a finished process in this or another pane", async (t) => {
  const updates: Task[][] = [];
  let release!: (page: Wire) => void;
  const tracker = codexTasks(
    () =>
      new Promise((done) => {
        release = done;
      }),
    (v) => updates.push(v),
    5,
  );
  t.after(() => tracker.close());
  const item = { id: "task", type: "commandExecution", processId: "42" };
  const send = (method: string, threadId = "parent") =>
    tracker.notify(method, { threadId, item, processId: "42" }, "parent");
  send("item/commandExecution/terminalInteraction", "other");
  send("item/started");
  send("item/commandExecution/terminalInteraction");
  send("item/commandExecution/terminalInteraction");
  await delay(25);
  send("item/completed");
  release({ data: [{ processId: "42", command: "private" }] });
  await delay(10);
  assert.deepEqual(
    updates.map((v) => v.length),
    [1, 0],
  );
  assert.equal(updates[0][0].number, "42");
});

const use = (id: string, name: string, input: Wire): Wire => ({
  type: "assistant",
  message: {
    role: "assistant",
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id, name, input }],
  },
});
const result = (tool_use_id: string, data: Wire): Wire => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id, content: "private" }] },
  toolUseResult: data,
});
const system = (subtype: string, params: Wire): Wire => ({ type: "system", subtype, ...params });

test("Claude: a background ACK, a foreground agent, a monitor and out-of-order notifications", () => {
  let rows: TaskRow[] = [];
  const push = (row: Wire) => {
    rows = claudeTasks(rows, row);
  };
  const task = {
    task_type: "local_agent",
    task_id: "a",
    tool_use_id: "launch",
    run_id: "r1",
    is_backgrounded: true,
  };
  push(use("launch", "Agent", { run_in_background: true, prompt: "private" }));
  push(system("task_started", task));
  push(result("launch", { agentId: "a", status: "async_launched", prompt: "private" }));
  assert.equal(rows.length, 1);
  push(use("mon", "Monitor", { command: "private", description: "Watch deployment" }));
  push(system("task_started", { task_id: "shell", task_type: "local_bash", tool_use_id: "mon" }));
  push(system("task_started", { task_id: "fg", task_type: "local_agent", is_backgrounded: false }));
  push(
    system("background_tasks_changed", {
      tasks: [task, { task_type: "local_bash", task_id: "shell" }],
    }),
  );
  assert.deepEqual(
    visibleTasks(rows)
      .map((t) => t.kind)
      .sort(),
    ["agent", "agent", "monitor"],
  );
  assert.equal(russian(rows.find((r) => r.kind === "monitor")!.label), "Деплой");
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  push(system("task_updated", { task_id: "fg", patch: { status: "paused" } }));
  assert.equal(visibleTasks(rows).length, 2);
  push(system("task_updated", { task_id: "fg", patch: { status: "running" } }));
  push(system("background_tasks_changed", { tasks: [] }));
  assert.deepEqual(
    rows.map((t) => t.id),
    ["fg"],
  );
  push(system("task_updated", { task_id: "fg", patch: { status: "failed" } }));
  push(system("task_progress", task));
  assert.equal(rows.length, 0);
  push(system("task_started", { ...task, run_id: "r2" }));
  push(system("task_notification", task));
  assert.equal(rows.length, 1);
  push(system("task_notification", { ...task, run_id: "r2" }));
  assert.equal(rows.length, 0);
});

test("Claude SDK: no pending approvals or transient shell icon for a Monitor", () => {
  const snapshots: TaskKind[][] = [];
  const stream = claudeTaskStream((tasks) => snapshots.push(tasks.map((t) => t.kind)));
  stream.notify(use("denied", "Bash", { run_in_background: true }));
  const denied = result("denied", {});
  denied.message.content[0].is_error = true;
  stream.notify(denied);
  stream.notify(use("mon", "Monitor", { description: "Watch deployment" }));
  assert.deepEqual(snapshots, []);
  const shell = { task_type: "local_bash", task_id: "running", description: "Watch deployment" };
  stream.notify(system("background_tasks_changed", { tasks: [shell] }));
  stream.notify(system("task_started", { ...shell, tool_use_id: "mon", is_backgrounded: true }));
  stream.notify(result("mon", { taskId: "running", timeoutMs: 30000 }));
  stream.notify(system("background_tasks_changed", { tasks: [shell] }));
  stream.notify(system("task_updated", { task_id: "running", patch: { status: "completed" } }));
  stream.notify(system("task_notification", { task_id: "running", status: "completed" }));
  stream.notify(system("background_tasks_changed", { tasks: [] }));
  stream.close();
  assert.deepEqual(snapshots, [["monitor"], []]);
});

test("Claude: retain only the category of a status check through roster updates", () => {
  let rows = claudeTasks(
    [],
    use("poll", "Bash", {
      description: "Wait",
      command: "sleep 5 && ".repeat(40) + "gh run view private",
      run_in_background: true,
    }),
    10,
  );
  assert.deepEqual(visibleTasks(rows), []);
  rows = claudeTasks(rows, result("poll", { backgroundTaskId: "shell" }), 100);
  rows = claudeTasks(
    rows,
    system("background_tasks_changed", {
      tasks: [{ task_type: "local_bash", task_id: "shell", description: "Wait" }],
    }),
    120,
  );
  assert.deepEqual(visibleTasks(rows), [
    { kind: "terminal", label: "GitHub Actions", startedAt: 100 },
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /private|gh run|sleep/);
});

test("Claude: Monitor uses taskId, TaskStop has no status, and neither leaks its command", () => {
  let rows = claudeTasks(
    [],
    use("mon", "Monitor", { description: "Watch deployment", command: "private" }),
  );
  rows = claudeTasks(
    rows,
    system("background_tasks_changed", {
      tasks: [{ task_type: "local_bash", task_id: "running", description: "Watch deployment" }],
    }),
  );
  rows = claudeTasks(rows, result("mon", { taskId: "running", timeoutMs: 30000 }));
  assert.deepEqual(
    visibleTasks(rows).map((t) => t.kind),
    ["monitor"],
  );
  const stop = result("stop", {
    task_id: "running",
    task_type: "local_bash",
    command: "private",
    message: "Stopped",
  });
  stop.message.content[0].is_error = true;
  assert.equal(claudeTasks(rows, stop).length, 1);
  stop.message.content[0].is_error = false;
  assert.deepEqual(claudeTasks(rows, stop), []);
});

test("Claude CLI: queued task notifications finish shells, pasted XML does not", () => {
  for (const status of ["completed", "failed"]) {
    const rows = claudeTasks([], {
      type: "attachment",
      attachment: {
        type: "task_status",
        taskId: "shell",
        taskType: "local_bash",
        status: "running",
      },
    });
    assert.equal(rows.length, 1);
    const attachment: Wire = {
      type: "queued_command",
      commandMode: "task-notification",
      prompt:
        "<task-notification>\n<task-id>shell</task-id>\n<status>" +
        status +
        "</status></task-notification>",
    };
    assert.deepEqual(claudeTasks(rows, { type: "attachment", attachment }), rows);
    attachment.origin = { kind: "task-notification" };
    assert.deepEqual(claudeTasks(rows, { type: "attachment", attachment }), []);
  }
});

test("Claude CLI: jobs outlive a reply, end on notification/handback and never leak across a process restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "forma-jobs-"));
  const dir = join(root, "projects", root.replace(/[^a-zA-Z0-9]/g, "-"));
  const uid = randomUUID(),
    id = "claude-" + uid;
  const file = join(dir, uid + ".jsonl"),
    owner = join(root, "sessions", "live.json");
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, "sessions"));
  const index = sessionIndex(join(root, "cache"), {
    claudeHome: root,
    codexHome: root,
    listCodex: async () => [],
  });
  t.after(async () => {
    index.close();
    await rm(root, { recursive: true, force: true });
  });
  const timestamp = new Date().toISOString();
  const start = (offset: number) =>
    writeFile(
      owner,
      JSON.stringify({
        kind: "interactive",
        pid: process.pid,
        sessionId: uid,
        status: "idle",
        startedAt: Date.parse(timestamp) + offset,
      }),
    );
  const record = (obj: Wire) =>
    JSON.stringify({ uuid: randomUUID(), timestamp, cwd: root, sessionId: uid, ...obj }) + "\n";
  await start(-2000);
  await writeFile(
    file,
    [
      { type: "user", message: { role: "user", content: "Проверь деплой" } },
      use("job", "Bash", {
        description: "Watch deployment private",
        run_in_background: true,
        command: "private",
      }),
      result("job", { backgroundTaskId: "shell", stdout: "private" }),
      use("child", "Agent", {
        run_in_background: true,
        subagent_type: "Explore",
        prompt: "private",
      }),
      result("child", { status: "async_launched", agentId: "agent" }),
      {
        type: "assistant",
        message: { role: "assistant", content: "Проверяю.", stop_reason: "end_turn" },
      },
    ]
      .map(record)
      .join(""),
  );
  const chat = await index.resolve(id);
  assert.equal(chat.busy, false);
  assert.deepEqual(
    chat.tasks.map((t) => russian(t.label)),
    ["Деплой", "Исследование проекта"],
  );
  assert.deepEqual((await index.resolve(id, chat.rev)).tasks, chat.tasks);
  const notification = {
    type: "user",
    message: {
      role: "user",
      content:
        "<task-notification><task-id>shell</task-id><status>completed</status></task-notification>",
    },
  };
  await appendFile(file, record(notification));
  assert.equal((await index.resolve(id)).tasks.length, 2);
  await appendFile(file, record({ ...notification, origin: { kind: "task-notification" } }));
  assert.deepEqual(
    (await index.resolve(id)).tasks.map((t) => t.kind),
    ["agent"],
  );
  await appendFile(
    file,
    record({
      type: "user",
      isMeta: true,
      origin: { kind: "peer", senderTaskId: "agent", handback: true },
    }),
  );
  assert.deepEqual((await index.resolve(id)).tasks, []);
  await appendFile(
    file,
    record({
      type: "attachment",
      attachment: {
        type: "task_status",
        taskId: "more",
        taskType: "local_bash",
        description: "private",
        status: "running",
      },
    }),
  );
  const live = await index.resolve(id);
  assert.equal(live.tasks.length, 1);
  await start(2000);
  assert.deepEqual((await index.resolve(id, live.rev)).tasks, []);
  const job = async (sessionId: string, state: string) => {
    const folder = join(root, "jobs", sessionId.slice(0, 8));
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "state.json"), JSON.stringify({ sessionId, state }));
  };
  const other = randomUUID();
  await job(uid, "blocked");
  await job(other, "blocked");
  await job(randomUUID(), "blocked");
  await job(randomUUID(), "working");
  assert.deepEqual((await index.resolve(id, live.rev)).tasks, [{ kind: "waiting", count: 2 }]);
  await job(other, "done");
  assert.deepEqual((await index.resolve(id, live.rev)).tasks, [{ kind: "waiting", count: 1 }]);
  await rm(owner);
  assert.deepEqual((await index.resolve(id, live.rev)).tasks, []);
  assert.doesNotMatch(
    (await readFile(join(root, "cache", "sessions.sqlite"))).toString(),
    /private/,
  );
});
