// Optional integration check. Runs the installed Codex App Server against a
// loopback Responses stub. No real account, user project or API key is used.
// A revert is confined to the disposable thread created below.
import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type { AddressInfo } from "node:net";
import type { ServerResponse } from "node:http";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, writeFile, rm, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { currentRollouts } from "../src/server/codex/codex-history.ts";
import { sessionIndex } from "../src/server/sessions/session-index.ts";
import { nativeHistory } from "../src/server/sessions/codex-journal.ts";
import {
  queueView,
  changeQueue,
  listQueue,
  recordSteer,
  finishSteers,
} from "../src/server/codex/native-queue.ts";
import type { QueueOwner } from "../src/server/codex/native-queue.ts";
import { tmpdir } from "node:os";
import { sampleCodex } from "../src/server/next-prompt.ts";
import type { SessionView, Wire } from "../src/shared/types.ts";

// What the App Server reported: method, state, turn and the client message.
type NativeEvent = [method: string, state: string, turn: string, clientId?: string];

const dir = await realpath(await mkdtemp(join(tmpdir(), "forma-native-")));
const timeout = (ms: number) => new Promise((r) => setTimeout(r, ms));
let proc: ChildProcessByStdio<Writable, Readable, null> | undefined,
  index: ReturnType<typeof sessionIndex> | undefined,
  events: NativeEvent[] = [],
  requests = 0,
  stashed: (() => void) | null | undefined,
  owner: QueueOwner | undefined,
  hold = false;
function respond(res: ServerResponse, step: number) {
  const text = step === 1 ? "Ответ один" : "Тестовый ответ " + step;
  const msg = {
    id: "msg_" + step,
    type: "message",
    status: "completed",
    role: "assistant",
    phase: "final_answer",
    content: [{ type: "output_text", text, annotations: [] }],
  };
  const response = {
    id: "resp_" + step,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    model: "gpt-5",
    error: null,
    incomplete_details: null,
  };
  const emit = (type: string, fields: object) =>
    res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...fields }) + "\n\n");
  emit("response.created", {
    response: { ...response, status: "in_progress", output: [] },
  });
  emit("response.output_item.added", {
    output_index: 0,
    item: { ...msg, status: "in_progress", content: [] },
  });
  emit("response.output_text.delta", {
    item_id: msg.id,
    output_index: 0,
    content_index: 0,
    delta: text,
  });
  emit("response.output_item.done", { output_index: 0, item: msg });
  emit("response.completed", {
    response: {
      ...response,
      status: "completed",
      output: [msg],
      usage: {
        input_tokens: 999,
        input_tokens_details: { cached_tokens: 230 },
        output_tokens: 19,
        output_tokens_details: { reasoning_tokens: 7 },
        total_tokens: 1018,
      },
    },
  });
  res.end();
}
const fake = createServer(async (req, res) => {
  for await (const _ of req) {
  }
  if (!req.url!.includes("/responses")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const n = ++requests;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.write(":ready\n\n");
  if (hold) stashed = () => respond(res, n);
  else respond(res, n);
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
const boot = `model_provider="test"
model="gpt-5"
check_for_update_on_startup=false
analytics.enabled=false
feedback.enabled=false
[model_providers.test]
name="Local"
base_url="http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1"
wire_api="responses"
request_max_retries=0
stream_max_retries=0
`;
try {
  await writeFile(join(dir, "config.toml"), boot);
  proc = spawn("codex", ["app-server", "--stdio"], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      CODEX_HOME: dir,
      LANG: "en_US.UTF-8",
      TMPDIR: dir,
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map<number, (message: Wire) => void>();
  let seq = 0;
  const write = (x: object) => proc!.stdin.write(JSON.stringify(x) + "\n");
  const rpc = (method: string, params: object) =>
    new Promise<Wire>((resolve, reject) => {
      const id = ++seq,
        timer = setTimeout(() => reject(Error("timeout " + method)), 12000);
      timer.unref();
      pending.set(id, (m) => {
        clearTimeout(timer);
        m.error ? reject(Error(method + " " + m.error.message.slice(0, 139))) : resolve(m.result);
      });
      write({ id, method, params });
    });
  proc.on("exit", () => {
    for (const done of pending.values()) done({ error: { message: "CLI closed" } });
  });
  createInterface({ input: proc.stdout }).on("line", (line) => {
    const m = JSON.parse(line);
    if (!m.method) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
      return;
    }
    if (m.id != null) {
      write({ id: m.id, error: { code: -32601, message: "not used" } });
      return;
    }
    const { method, params: p } = m;
    const i = p?.item;
    if (
      ["item/started", "item/completed"].includes(method) &&
      i?.type === "userMessage" &&
      p.turnId === owner?.turnId
    )
      recordSteer(owner, i.clientId);
    if (method === "error") console.log("test error", p.error?.message?.slice(0, 115));
    if (
      [
        "turn/started",
        "turn/completed",
        "item/started",
        "item/completed",
        "thread/compacted",
        "thread/tokenUsage/updated",
      ].includes(method)
    )
      events.push([method, i?.type || p.turn?.status || "", p.turnId || p.turn?.id, i?.clientId]);
  });
  async function until(fn: () => unknown) {
    for (let i = 0; i < 130; i++) {
      if (fn()) return;
      await timeout(50);
    }
    throw Error("native timeout " + JSON.stringify(events.slice(-8).map((e) => e.slice(0, 2))));
  }
  await rpc("initialize", {
    clientInfo: { name: "forma_test", version: "1" },
    capabilities: { experimentalApi: true },
  });
  write({ method: "initialized", params: {} });
  const { thread } = await rpc("thread/start", {
    cwd: dir,
    modelProvider: "test",
    model: "gpt-5",
    sandbox: "read-only",
    approvalPolicy: "never",
  });
  assert.equal(thread.modelProvider, "test");
  assert.equal(thread.cwd, dir);
  assert.ok(thread.path?.startsWith(join(dir, "sessions") + "/"));
  const threadId = thread.id,
    input = (text: string) => [{ type: "text", text, text_elements: [] }];
  const turnEnds = () => events.filter((e) => e[0] === "turn/completed");
  const firstId = randomUUID();
  await rpc("turn/start", {
    threadId,
    clientUserMessageId: firstId,
    input: input("Первый тест"),
  });
  await until(() => turnEnds().length === 1);
  assert.ok(events.some((x) => x[3] === firstId));
  assert.equal(turnEnds()[0][1], "completed");
  const prediction = await sampleCodex(rpc, threadId, turnEnds()[0][2]);
  assert.equal(prediction, "Тестовый ответ 2");
  assert.equal(turnEnds().length, 1, "Prediction must not create a new turn");
  events = [];
  await rpc("thread/compact/start", { threadId });
  await until(() => turnEnds().length > 0);
  assert.ok(events.some((e) => e[0] === "item/started" && e[1] === "contextCompaction"));
  assert.ok(events.some((e) => e[0] === "item/completed" && e[1] === "contextCompaction"));
  hold = true;
  events = [];
  const next = await rpc("turn/start", {
    threadId,
    clientUserMessageId: randomUUID(),
    input: input("Очередь"),
  });
  await until(() => !!stashed);
  owner = { active: true, rpc, turnId: next.turn.id };
  const clientId = randomUUID();
  await rpc("thread/queue/add", {
    threadId,
    input: input("Уточнение"),
    clientUserMessageId: clientId,
  });
  const state = queueView(await listQueue(rpc, threadId));
  await changeQueue(
    rpc,
    threadId,
    {
      op: "steer",
      key: state.items[0].key,
      version: state.version,
      turn: owner.turnId,
    },
    owner,
  );
  assert.equal((await listQueue(rpc, threadId)).length, 1);
  hold = false;
  stashed!();
  await until(() => turnEnds().length);
  await finishSteers(owner);
  assert.ok(events.some((x) => x[3] === clientId));
  assert.equal((await listQueue(rpc, threadId)).length, 0);
  events = [];
  hold = true;
  stashed = null;
  const last = await rpc("turn/start", {
    threadId,
    clientUserMessageId: randomUUID(),
    input: input("Остановка"),
  });
  await until(() => !!stashed);
  owner = { active: true, rpc, turnId: last.turn.id };
  const stoppedId = randomUUID();
  await rpc("thread/queue/add", {
    threadId,
    input: input("Проверка сохранения очереди"),
    clientUserMessageId: stoppedId,
  });
  const q2 = queueView(await listQueue(rpc, threadId));
  await changeQueue(
    rpc,
    threadId,
    {
      op: "steer",
      key: q2.items[0].key,
      version: q2.version,
      turn: owner.turnId,
    },
    owner,
  );
  await rpc("turn/interrupt", { threadId, turnId: last.turn.id });
  await until(() => turnEnds().length);
  await finishSteers(owner);
  assert.equal(turnEnds()[0][1], "interrupted");
  assert.ok(!events.some((x) => x[3] === stoppedId));
  assert.equal((await listQueue(rpc, threadId)).length, 1);

  const create = (name: string) =>
    sessionIndex(join(dir, name), {
      codexHome: dir,
      claudeHome: dir,
      legacyCodex: (uid, stop) => nativeHistory(rpc, uid, stop),
      // Even when a later CLI returns the right path, exercise a stale catalog.
      listCodex: async (ids) => currentRollouts(rpc, [{ ...thread, source: "appServer" }], ids),
    });
  const key = "codex-" + threadId;
  const waitRows = async (n: number) => {
    for (let i = 0; i < 45; i++) {
      const view = await index!.resolve(key);
      if (!view.busy && view.messages!.length === n) return view;
      await timeout(100);
    }
    throw Error("Expected " + n + " rows from the test journal.");
  };
  index = create("cache");
  const before = await waitRows(8);
  const compactCount = (view: SessionView) =>
    view.messages!.flatMap((m) => m.work?.steps || []).filter((s) => s.kind === "compact").length;
  assert.equal(compactCount(before), 1);
  const page = await rpc("thread/turns/list", {
    threadId,
    sortDirection: "desc",
    itemsView: "summary",
    limit: 3,
  });
  assert.equal(page.data[0].id, last.turn.id);
  assert.equal(thread.modelProvider, "test");
  const reverted = await rpc("thread/revert", {
    threadId,
    beforeTurnId: last.turn.id,
  });
  assert.equal(reverted.thread.id, threadId);
  await index!.list(true);
  const kept = await waitRows(6);
  assert.equal(compactCount(kept), 1);
  assert.ok(!kept.messages!.some((m) => m.text === "Остановка"));
  assert.notEqual(before.rev, kept.rev);
  // An interrupted steer remains queued. Codex starts it automatically
  // following the next prompt. There must be exactly one recorded copy.
  events = [];
  hold = false;
  await rpc("turn/start", {
    threadId,
    clientUserMessageId: randomUUID(),
    input: input("После отката"),
  });
  await until(() => turnEnds().length >= 2);
  const after = await waitRows(10);
  assert.equal(after.messages!.filter((m) => m.clientId === stoppedId).length, 1);
  assert.equal((await listQueue(rpc, threadId)).length, 0);
  assert.equal(after.messages!.at(-4)!.text, "После отката");
  index!.close();
  index = create("cold");
  const cold = await waitRows(10);
  assert.deepEqual(
    cold.messages!.map((x) => x.text),
    after.messages!.map((x) => x.text),
  );
  assert.equal(compactCount(cold), 1);
  console.log(
    "OK — native Codex compaction, steer, interrupt, revert, automatic delivery and cold history",
  );
} finally {
  index?.close();
  if (proc?.exitCode === null) {
    proc.stdin.end();
    await Promise.race([once(proc, "exit"), timeout(900)]);
    if (proc.exitCode === null) proc.kill();
  }
  fake.closeAllConnections();
  fake.close();
  await rm(dir, { recursive: true, force: true });
}
