import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionIndex } from "../../src/server/sessions/session-index.ts";
import { nativeHistory, rolloutKey } from "../../src/server/sessions/codex-journal.ts";
import { currentRollouts, isThreadFile } from "../../src/server/codex/codex-history.ts";
import { runCodex } from "../../src/server/codex/codex-turn.ts";
import { formatReply } from "../../src/shared/reply-format.ts";
import {
  preferences,
  configuredModels,
  modelsFrom,
  mergeCodexLimits,
  codexFailure,
} from "../../src/server/codex/codex-options.ts";
import { codexApproval, decide } from "../../src/server/access-server.ts";
import {
  changeQueue,
  recordSteer,
  finishSteers,
  queueView,
  listQueue,
} from "../../src/server/codex/native-queue.ts";
import {
  answerCodex,
  codexElicitation,
  codexQuestions,
} from "../../src/server/codex/codex-input.ts";
import {
  startCompaction,
  endCompaction,
  settleCodexWork,
} from "../../src/shared/codex-progress.ts";
import type { QueueOwner } from "../../src/server/codex/native-queue.ts";
import type { TurnOptions } from "../../src/server/codex/codex-turn.ts";
import type { NativeSession } from "../../src/server/sessions/session-index.ts";
import type { ReadMessage } from "../../src/server/sessions/reply-reader.ts";
import type { AnswerStream } from "../../src/server/sessions/turn-stream.ts";
import type { Message, Step, Wire, Work } from "../../src/shared/types.ts";
import { russian, says } from "./russian.ts";

async function tmp(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), "forma-codex-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
const row = (type: string, payload: Wire) =>
  JSON.stringify({
    timestamp: new Date().toISOString(),
    ordinal: 42,
    type,
    payload,
  }) + "\n";
const event = (type: string, params = {}) => row("event_msg", { type, turn_id: "t", ...params });
const item = (type: string, id: string, extras = {}) =>
  event("item_completed", { item: { type, id, ...extras } });
const tokens = (n: number, output = 15) =>
  event("token_count", {
    info: {
      last_token_usage: { total_tokens: n, output_tokens: output },
      total_token_usage: { output_tokens: output },
      model_context_window: 258400,
    },
  });
const start = event("task_started");
const done = event("task_complete", { duration_ms: 1234 });
const compact = row("compacted", {
  message: "private summary",
  replacement_history: [{ role: "developer", text: "private instructions" }],
});
const end = item("ContextCompaction", "compaction-id");
const answer = item("AgentMessage", "a", {
  phase: "final_answer",
  content: [{ type: "text", text: "Готово" }],
});
const user = item("UserMessage", "u", {
  content: [{ type: "text", text: "Привет" }],
});

async function fixture(t: TestContext, content: string) {
  const root = await tmp(t),
    id = randomUUID(),
    key = "codex-" + id;
  await mkdir(join(root, "sessions"));
  const path = join(root, "sessions", "rollout-" + id + ".jsonl");
  await writeFile(path, content);
  const create = () =>
    sessionIndex(join(root, "cache"), {
      codexHome: root,
      claudeHome: root,
      listCodex: async () => [{ id, path, cwd: root, source: "vscode", modelProvider: "openai" }],
    });
  let index = create();
  t.after(() => index.close());
  return {
    append: (text: string) => appendFile(path, text),
    read: (rev?: string) => index.resolve(key, rev),
    reopen() {
      index.close();
      index = create();
    },
    search: (q: string) => index.search(q),
  };
}

test("Desktop browser retries form one action, with its public title but no directive, code or arguments", async (t) => {
  const note = (id: string, text: string) =>
    item("AgentMessage", id, {
      phase: "commentary",
      content: [{ type: "text", text }],
    });
  const call = (id: string, status: string) =>
    item("McpToolCall", id, {
      server: "cua_repl",
      tool: "js",
      arguments: { code: "private", title: "private" },
      status,
    });
  const marker = '::browser-complete{title="Сверил оформление открытого чата T3"}';
  const f = await fixture(
    t,
    start +
      user +
      note("n1", "Начинаю проверку") +
      item("CommandExecution", "c", { command: "private" }) +
      call("first", "failed") +
      call("second", "completed") +
      note("boundary", marker),
  );
  const partial = await f.read();
  assert.equal(partial.activity, "Сверил оформление открытого чата T3");
  assert.doesNotMatch(JSON.stringify(partial.messages), /browser-complete|private/);
  await f.append(
    note("n2", "Нашёл расхождение") +
      item("AgentMessage", "a", {
        phase: "final_answer",
        content: [{ type: "text", text: "В документации " + marker }],
      }) +
      done,
  );
  f.reopen();
  const answer = (await f.read()).messages!.at(-1);
  assert.equal(answer!.text, "В документации " + marker);
  assert.deepEqual(
    answer!.work!.steps.map((s) => s.kind),
    ["note", "command", "browser", "browser", "note"],
  );
  assert.equal(answer!.work!.steps[2].failed, true);
  assert.equal(answer!.work!.steps[3].heading, "Сверил оформление открытого чата T3");
  assert.doesNotMatch(JSON.stringify(answer!.work), /browser-complete|private/);
});

test("Desktop task inventory replaces prior levels and never counts exited sessions or matching user text", async (t) => {
  const snapshot = (content: string, role = "developer") =>
    row("response_item", {
      type: "message",
      role,
      content: [
        { type: "input_text", text: "<command_sessions>" + content + "</command_sessions>" },
      ],
    });
  const f = await fixture(
    t,
    start +
      user +
      snapshot("running 10 20 (in use) | exited; poll to collect 30 40 | 3 omitted") +
      snapshot("running 500", "user") +
      item("SubAgentActivity", "a", { kind: "started", agent_thread_id: "child" }),
  );
  let r = await f.read();
  assert.deepEqual(
    r.tasks.map((t) => t.number || t.kind),
    ["10", "20", "agent"],
  );
  await f.append(snapshot("running 20 20 | exited; poll to collect 10"));
  const next = await f.read(r.rev);
  assert.equal(next.rev, r.rev);
  assert.deepEqual(
    next.tasks.map((t) => t.number || t.kind),
    ["20", "agent"],
  );
  assert.deepEqual((await f.read(next.rev)).tasks, next.tasks);
  f.reopen();
  assert.deepEqual((await f.read()).tasks, next.tasks);
  await f.append(
    item("SubAgentActivity", "b", { kind: "completed", agent_thread_id: "child" }) +
      snapshot("none"),
  );
  r = await f.read();
  assert.deepEqual(r.tasks, []);
  assert.doesNotMatch(JSON.stringify(r), /command_sessions|poll to collect/);
});

test("Codex after native revert: prefer the confirmed segment and retain its paged prefix once", async (t) => {
  const root = await tmp(t);
  const dir = join(root, "sessions");
  await mkdir(dir);
  const id = randomUUID(),
    key = "codex-" + id;
  const path = join(dir, "rollout-" + id + ".jsonl");
  const moved = join(dir, "rollout-" + id + "_" + randomUUID() + ".jsonl");
  const entry = {
    id,
    path,
    cwd: root,
    source: "vscode",
    modelProvider: "openai",
  };
  await writeFile(path, start + user + answer.replace("Готово", "Отменено") + done);
  const kept: Wire[] = [
    {
      id: "a",
      status: "completed",
      items: [
        {
          type: "userMessage",
          id: "older-u",
          clientId: "client",
          content: [{ type: "text", text: "Раньше" }],
        },
        { type: "reasoning", id: "private", content: ["private content"] },
        {
          type: "agentMessage",
          id: "older-a",
          text: "Ответ",
          phase: "final_answer",
        },
      ],
    },
    {
      id: "b",
      status: "completed",
      items: [{ type: "contextCompaction", id: "old-compaction" }],
    },
  ];
  let reads = 0;
  async function rpc(method: string, p: Wire) {
    assert.equal(p.threadId, id);
    if (method === "thread/read") {
      assert.equal(p.includeTurns, false);
      reads++;
      return { thread: { id, path: moved } };
    }
    assert.equal(method, "thread/turns/list");
    assert.equal(p.sortDirection, "asc");
    if (!p.cursor) return { data: kept.slice(0, 1), nextCursor: "next" };
    assert.equal(p.cursor, "next");
    return { data: kept.slice(1) };
  }
  function create(name: string) {
    return sessionIndex(join(root, name), {
      codexHome: root,
      claudeHome: root,
      listCodex: (segments) => currentRollouts(rpc, [entry], segments),
      legacyCodex: (uid, boundary) => nativeHistory(rpc, uid, boundary),
    });
  }
  let index = create("cache");
  t.after(() => index.close());
  const old = await index.resolve(key);
  assert.equal(old.messages!.at(-1)!.text, "Отменено");
  assert.equal(reads, 0);
  await writeFile(moved, row("session_meta", { id, history_base: { thread_id: randomUUID() } }));
  await index.list(true);
  const after = await index.resolve(key, old.rev);
  assert.equal(reads, 1);
  assert.equal(after.rolloutKey, rolloutKey(moved));
  assert.notEqual(after.rolloutKey, old.rolloutKey);
  assert.deepEqual(
    after.messages!.map((m) => m.text),
    ["Раньше", "Ответ", ""],
  );
  assert.equal(after.messages![0].clientId, "client");
  assert.equal(after.messages!.at(-1)!.work!.steps[0].kind, "compact");
  assert.doesNotMatch(JSON.stringify(after.messages), /private content|Отменено/);
  kept.push({
    id: "t",
    status: "completed",
    items: [{ type: "agentMessage", id: "native-copy", text: "Лишняя копия" }],
  });
  await appendFile(moved, start + user + answer + done);
  const again = await index.resolve(key, after.rev);
  assert.deepEqual(
    again.messages!.map((m) => m.text),
    ["Раньше", "Ответ", "", "Привет", "Готово"],
  );
  index.close();
  index = create("cold");
  assert.equal(JSON.stringify((await index.resolve(key)).messages), JSON.stringify(again.messages));
  assert.ok(!isThreadFile(moved, randomUUID()));
  assert.ok(!isThreadFile(path + ".bak", id));
  const adjacent = { ...entry, id: randomUUID() };
  for (const bad of [
    () => {
      throw Error("unavailable");
    },
    () => ({ thread: { id: adjacent.id, path: moved } }),
  ] as (() => Wire)[])
    assert.deepEqual(await currentRollouts(bad, [entry, adjacent], new Set([id])), [adjacent]);
});

test("Codex pagination terminates if the server repeats its cursor", async () => {
  for (const read of [nativeHistory, listQueue, modelsFrom]) {
    let n = 0;
    const repeat = async () => {
      assert.ok(++n <= 2);
      return { data: [], nextCursor: "same" };
    };
    await assert.rejects(read(repeat, randomUUID()), says(/повторил страницу/));
  }
});

test("Proposed plans are quotable messages when delivered alone, notes when followed by a full answer", async (t) => {
  const proposal = item("Plan", "p", { text: "## Предлагаю\n\n1. Проверить" });
  const one = await fixture(t, start + user + proposal + done);
  const first = await one.read();
  assert.equal(first.messages!.at(-1)!.text, "## Предлагаю\n\n1. Проверить");
  assert.ok(first.messages!.at(-1)!.proposal);
  assert.equal(first.messages!.at(-1)!.id, "p");
  const two = await fixture(t, start + user + proposal + answer + done);
  const result = await two.read();
  assert.equal(result.messages!.length, 2);
  assert.equal(result.messages!.at(-1)!.text, "Готово");
  assert.match(result.messages!.at(-1)!.work!.steps[0].text, /Проверить/);
});

test("Sparse limits retain other windows and report the latest exhausted reset, only for the main allowance", () => {
  const now = 1800000000;
  const short = {
    usedPercent: 100,
    windowDurationMins: 300,
    resetsAt: now + 3600,
  };
  const week = {
    usedPercent: 100,
    windowDurationMins: 10080,
    resetsAt: now + 86400,
  };
  const a = mergeCodexLimits([], { primary: short });
  const both = mergeCodexLimits(a, { limitId: "codex", secondary: week });
  assert.deepEqual(
    both.map((x) => x.minutes),
    [300, 10080],
  );
  assert.equal(
    mergeCodexLimits(both, {
      limitId: "images",
      primary: { ...short, usedPercent: 25 },
    }),
    both,
  );
  const err = { codexErrorInfo: "usageLimitExceeded" };
  const msg = codexFailure(err, both, now * 1000);
  assert.match(russian(msg!), /Сброс/);
  assert.equal(msg, codexFailure(err, both.slice(1), now * 1000));
  assert.notEqual(msg, codexFailure(err, a, now * 1000));
  assert.match(codexFailure(err, both, (now + 86401) * 1000)!, /Usage/);
  assert.match(codexFailure(err, [{ used: 100 }, ...both], now * 1000)!, /Usage/);
  assert.match(codexFailure({ codexErrorInfo: "contextWindowExceeded" })!, /compact/);
  assert.equal(codexFailure({ message: "Other failure" }), "Other failure");
});

test("Old Codex requests use the original single action decision shape and show file changes", async () => {
  let prompt: string | undefined,
    calls = 0;
  const ask = async (...fields: unknown[]) => {
    calls++;
    prompt = fields.join(" ");
    return true;
  };
  assert.deepEqual(
    await codexApproval("execCommandApproval", { command: ["echo", "a b"] }, ask, "/tmp"),
    { decision: "approved" },
  );
  assert.match(prompt!, /"a b"/);
  assert.deepEqual(
    await codexApproval(
      "applyPatchApproval",
      {
        fileChanges: {
          "doc.md": {
            type: "update",
            unified_diff: "+test",
            move_path: "new.md",
          },
        },
      },
      ask,
      "/tmp",
    ),
    { decision: "approved" },
  );
  assert.match(prompt!, /doc.md[\s\S]+new.md[\s\S]+\+test/);
  const refused = await codexApproval(
    "execCommandApproval",
    { command: ["cmd"] },
    async () => false,
    "/tmp",
  );
  assert.ok((refused.decision as { denied: unknown }).denied);
  assert.equal((await codexApproval("applyPatchApproval", {}, ask, "/tmp")).decision, "abort");
  assert.equal(
    (
      await codexApproval(
        "item/commandExecution/requestApproval",
        { availableDecisions: ["cancel"], command: "x" },
        ask,
        "/tmp",
      )
    ).decision,
    "cancel",
  );
  assert.equal(calls, 2);
});

test("Desktop: a partial read across compaction keeps the two real snapshots and excludes the replacement history", async (t) => {
  const f = await fixture(
    t,
    start +
      user +
      event("thread_settings_applied", {
        thread_settings: {
          model: "gpt-a",
          reasoning_effort: "high",
          service_tier: "priority",
        },
      }) +
      tokens(244147) +
      item("Extension", "web", {
        kind: "web.search",
        query: "private search",
      }) +
      compact,
  );
  const running = await f.read();
  assert.equal(running.busy, true);
  const get = (data: NativeSession) => data.messages!.at(-1)!.work!.steps;
  assert.equal(get(running).at(-1)!.status, "running");
  assert.equal(get(running).at(-1)!.before, 244147);
  f.reopen();
  await f.append(
    tokens(81688) +
      end +
      end +
      item("Reasoning", "r", { summary_text: ["**Other heading**"] }) +
      tokens(82400, 25) +
      answer +
      done,
  );
  const result = await f.read(running.rev);
  assert.deepEqual(
    get(result).map((x) => x.kind),
    ["web", "compact"],
  );
  const step = get(result).at(-1);
  assert.deepEqual(
    [step!.before, step!.after, step!.status, step!.heading],
    [244147, 81688, "completed", undefined],
  );
  assert.equal(result.messages!.at(-1)!.work!.output, 25);
  assert.equal(result.usage!.used, 82400);
  assert.equal(result.serviceTier, "priority");
  assert.equal(result.messages!.at(-1)!.effort, "high");
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.deepEqual(f.search("private"), []);
  assert.equal((await f.read(result.rev)).messages, undefined);
});

test("A stand-alone compaction, a failed compaction and a stopped answer outlive reload", async (t) => {
  const f = await fixture(t, start + tokens(200) + compact + tokens(25) + end + done);
  const m = (await f.read()).messages;
  assert.equal(m!.length, 1);
  assert.ok(m![0].workOnly);
  assert.equal(m![0].work!.steps[0].after, 25);
  await f.append(
    event("task_started", { turn_id: "two" }) +
      event("item_started", {
        turn_id: "two",
        item: { type: "ContextCompaction", id: "c2" },
      }) +
      event("turn_aborted", { turn_id: "two" }),
  );
  const q = (await f.read()).messages!.at(-1);
  assert.equal(q!.work!.steps.length, 1);
  assert.equal(q!.work!.steps[0].status, "interrupted");
  await f.append(
    event("task_started", { turn_id: "three" }) +
      event("item_started", {
        turn_id: "three",
        item: { type: "ContextCompaction", id: "c3" },
      }) +
      event("turn_failed", { turn_id: "three" }),
  );
  f.reopen();
  const final = await f.read();
  assert.equal(final.messages!.length, 3);
  assert.equal(final.messages!.at(-1)!.work!.steps[0].failed, true);
  assert.equal(final.busy, false);
});

test("Codex keeps a compaction before a user correction in the same turn", async (t) => {
  const f = await fixture(
    t,
    start +
      user +
      tokens(200) +
      compact +
      tokens(50) +
      end +
      item("UserMessage", "next", {
        content: [{ type: "text", text: "Еще вопрос" }],
      }) +
      answer +
      done,
  );
  const { messages } = await f.read();
  assert.deepEqual(
    messages!.map((x) => x.text),
    ["Привет", "Еще вопрос", "Готово"],
  );
  assert.equal(messages![1].before!.at(-1)!.after, 50);
  assert.equal(messages![2].work!.steps.length, 0);
});

test("Never infer a compaction or its counts from a smaller context alone", async (t) => {
  const f = await fixture(t, start + user + tokens(11000) + tokens(201) + answer + done);
  assert.equal((await f.read()).messages!.at(-1)!.work!.steps.length, 0);
  const work: Work = { steps: [] };
  startCompaction(work, "one", 123);
  endCompaction(work, "one", "completed", 123);
  startCompaction(work, "two", 123);
  settleCodexWork(work, "failed", 20);
  assert.deepEqual(
    work.steps.map((s) => [s.status, s.after]),
    [
      ["completed", undefined],
      ["failed", undefined],
    ],
  );
});

test("Journal: an asynchronous notice cannot replace the final reply or include hook context", async (t) => {
  const f = await fixture(
    t,
    start +
      user +
      answer +
      event("hook_completed", {
        run: {
          entries: [
            { kind: "warning", text: "\u001b[31mПредупреждение\u001b[0m" },
            { kind: "context", text: "internal context" },
          ],
        },
      }) +
      item("AgentMessage", "side", {
        delivery: "async",
        content: [{ type: "text", text: "Уведомление" }],
      }) +
      done,
  );
  const { messages } = await f.read();
  assert.equal(messages!.length, 2);
  assert.equal(messages![1].text, "Готово");
  assert.deepEqual(
    messages![1].work!.steps.map((x) => x.text),
    ["Предупреждение", "Уведомление"],
  );
  assert.doesNotMatch(JSON.stringify(messages), /internal context/);
});

test("A Codex question is single use, honors exact native IDs and expires on close", async () => {
  const log: Wire[] = [],
    session = codexQuestions((x) => log.push(x));
  const q = {
    questions: [
      { id: " a ", question: "1?" },
      { id: "__proto__", question: "2?" },
    ],
  };
  const p = session.ask(1, q),
    id = log[0].approval.id;
  assert.equal(answerCodex(id, ["A"]), false);
  assert.equal(answerCodex(id, ["A", "B"]), true);
  assert.equal(answerCodex(id, ["C", "D"]), false);
  const result = await p;
  assert.deepEqual(result.answers[" a "].answers, ["A"]);
  assert.deepEqual(result.answers.__proto__.answers, ["B"]);
  const next = session.ask(2, q);
  const last = log.at(-1).approval.id;
  session.close();
  assert.deepEqual(await next, { answers: {} });
  assert.equal(answerCodex(last, ["C", "D"]), false);
});

test("Fresh chats reflect local Codex settings, constrained by current catalog capabilities", async () => {
  const data = ["standard", "fast"].map((model, i) => ({
    model,
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
    defaultReasoningEffort: "low",
    serviceTiers: i ? [{ id: "priority" }] : [],
    isDefault: !i,
  }));
  const rpc = (config?: Wire) => async (method: string, params: Wire) => {
    if (method === "model/list") return { data };
    assert.equal(method, "config/read");
    assert.equal(params.includeLayers, false);
    if (!config) throw Error("optional query failed");
    return { config };
  };
  for (const tier of ["fast", "priority"]) {
    const list = await configuredModels(
      rpc({
        service_tier: tier,
        model: "fast",
        model_reasoning_effort: "high",
        other: "private",
      }),
    );
    assert.equal(list[1].effort, "high");
    assert.equal(list[1].tier, "priority");
    assert.equal(list[0].tier, undefined);
    assert.deepEqual(
      list.map((m) => m.default),
      [false, true],
    );
    assert.doesNotMatch(JSON.stringify(list), /private/);
  }
  assert.deepEqual(
    await configuredModels(rpc({ model: "retired", model_reasoning_effort: "unknown" })),
    await configuredModels(rpc()),
  );
});

test("Use the resumed model, not the catalog default, for image capabilities", async () => {
  const models = ["default", "vision"].map((id, index) => ({
    model: id,
    supportedReasoningEfforts: [],
    inputModalities: index ? ["image"] : ["text"],
    isDefault: !index,
  }));
  const rpc = async () => ({ data: models });
  assert.deepEqual(await preferences(rpc, undefined, ["img"], "vision"), {});
  await assert.rejects(preferences(rpc, undefined, ["img"], "default"), says(/изображения/));
  await assert.rejects(preferences(rpc, undefined, ["img"]), says(/изображения/));
});

test("An accepted steer stays queued until Codex records that exact client id, even on Stop or a racing receipt", async () => {
  for (const scenario of ["early", "late", "stop", "edited", "failed-delete", "rejected"]) {
    const item = {
      id: randomUUID(),
      clientUserMessageId: randomUUID(),
      input: [{ type: "text", text: "Тест" }],
    };
    const id = item.clientUserMessageId;
    let items = [item],
      deletes = 0;
    const owner: QueueOwner = { active: true, turnId: "same-turn", rpc };
    async function rpc(method: string, params: Wire) {
      assert.equal(params.threadId, "thread");
      if (method === "thread/queue/list") return { data: structuredClone(items) };
      if (method === "thread/queue/delete") {
        assert.equal(params.queuedSubmissionId, item.id);
        deletes++;
        if (scenario === "failed-delete") return { deleted: false };
        items = [];
        return { deleted: true };
      }
      assert.equal(method, "turn/steer");
      assert.equal(params.clientUserMessageId, id);
      if (scenario === "early") recordSteer(owner, id);
      if (scenario === "rejected") throw Error("Rejected");
      return { turnId: owner.turnId };
    }
    const send = () =>
      changeQueue(
        rpc,
        "thread",
        {
          op: "steer",
          key: item.id,
          version: queueView(items).version,
          turn: owner.turnId,
        },
        owner,
      );
    if (scenario === "rejected") {
      await assert.rejects(send(), /Rejected/);
      assert.equal(owner.receipts!.size, 0);
      assert.equal(items.length, 1);
      continue;
    }
    await send();
    if (scenario !== "early") {
      recordSteer(owner, "another-id");
      assert.equal(deletes, 0);
      assert.ok(queueView(items, true, owner.receipts).items[0].steering);
      await assert.rejects(send(), says(/уже запрошена/));
      if (scenario === "edited") item.input[0].text = "Изменено в Codex";
      if (scenario !== "stop") {
        recordSteer(owner, id);
        recordSteer(owner, id);
      }
    }
    await finishSteers(owner);
    assert.equal(deletes, ["stop", "edited"].includes(scenario) ? 0 : 1);
    assert.equal(items.length, ["early", "late"].includes(scenario) ? 0 : 1);
    if (scenario === "failed-delete" || scenario === "edited") {
      assert.ok(queueView(items, true, owner.receipts).items[0].delivered);
      assert.ok(
        queueView(items, false, undefined, [{ role: "user", clientId: id }]).items[0].delivered,
      );
    }
  }
});

test("MCP asks about one action, never picks a persistent grant or opens a link", async () => {
  const form = {
    mode: "form",
    serverName: "service",
    message: "Confirm once?",
    requestedSchema: {
      type: "object",
      properties: { choice: { enum: ["always", "once"] } },
      required: ["choice"],
    },
  };
  let calls = 0;
  const ask = async () => {
    calls++;
    return true;
  };
  assert.equal((await codexElicitation(form, ask)).content!.choice, "once");
  assert.equal((await codexElicitation(form, async () => false)).action, "decline");
  assert.equal((await codexElicitation({ ...form, mode: "url" }, ask)).action, "cancel");
  form.requestedSchema.properties.choice.enum = ["always"];
  assert.equal((await codexElicitation(form, ask)).action, "cancel");
  assert.equal(calls, 1);
});

const quote = (messageId: string) =>
  formatReply([{ kind: "quote", source: { messageId }, text: "Фрагмент" }], "Что это?");

// End-to-end stdio. This Codex replacement has no model or network connection.
const cli = `#!/usr/bin/env node
const read=require("node:readline").createInterface({input:process.stdin});
const send=x=>console.log(JSON.stringify(x));
let threadId,turnId="local",scenario;
const notify=(method,fields={})=>send({method,params:{threadId,turnId,...fields}});
const complete=(status="completed")=>notify("turn/completed",{turn:{id:turnId,status,items:[]}});
const item={type:"contextCompaction",id:"c"};
read.on("line",line=>{
 const m=JSON.parse(line),ok=result=>send({id:m.id,result});
 if(m.method==="initialize")return ok({});
 if(m.method==="account/read")return ok({account:{type:"chatgpt"}});
 if(m.method==="thread/resume"){
  threadId=m.params.threadId;
  notify("turn/completed",{turnId:"old",turn:{id:"old",status:"failed",items:[]}});
  return ok({thread:{id:threadId},modelProvider:"openai",model:"test",sandbox:{type:"readOnly"},approvalPolicy:"untrusted",approvalsReviewer:"user"});
 }
 if(m.method==="turn/start"||m.method==="thread/compact/start"){
  scenario=m.params.input?.[0]?.text||"compact";
  ok(scenario==="compact"?{}:{turn:{id:turnId}});
  notify("turn/started",{turn:{id:turnId}});
  if(scenario==="browser"){
    const directive='::browser-complete{title="Сверил оформление чата T3"}';
    const item={type:"agentMessage",id:"label",phase:"commentary",text:directive};
    notify("item/completed",{item:{type:"mcpToolCall",id:"browser",server:"cua_repl",tool:"js",status:"completed"}});
    for(const delta of [":",":b","rowser-complete",directive.slice("::browser-complete".length)])
      notify("item/agentMessage/delta",{itemId:item.id,delta});
    notify("item/completed",{item});
    notify("item/started",{item:{type:"subAgentActivity",kind:"started",id:"agent",agentThreadId:"one"}});
    notify("item/completed",{item:{type:"subAgentActivity",kind:"started",id:"agent",agentThreadId:"one"}});
    notify("item/commandExecution/terminalInteraction",{processId:"410",itemId:"shell",stdin:"private"});
    notify("item/completed",{item:{type:"commandExecution",id:"shell",processId:"410",status:"completed"}});
    notify("item/completed",{item:{type:"subAgentActivity",kind:"completed",id:"agent2",agentThreadId:"one"}});
    notify("item/agentMessage/delta",{itemId:"text",delta:":"});
    notify("item/agentMessage/delta",{itemId:"text",delta:"пример"});
    notify("item/completed",{item:{type:"agentMessage",id:"text",phase:"final_answer",text:":пример"}});
    return complete();
  }
  if(scenario==="proposal"||scenario==="partial-plan"){
    notify("item/plan/delta",{itemId:"proposal",delta:"## Мой"});
    notify("item/plan/delta",{itemId:"proposal",delta:" план"});
    if(scenario==="partial-plan")return complete("interrupted");
    notify("item/completed",{item:{type:"plan",text:"## Мой план целиком",id:"proposal"}});
    return complete();
  }
  if(scenario==="limits"){
    send({method:"account/rateLimits/updated",params:{rateLimits:{limitId:"codex",primary:{
      windowDurationMins:300, usedPercent:100, resetsAt:Math.floor(Date.now()/1000)+8000}}}});
    notify("error",{willRetry:false,error:{message:"exhausted",codexErrorInfo:"usageLimitExceeded"}});
    return complete("failed");
  }
  if(scenario==="approve"){
    send({method:"execCommandApproval",id:"cross",params:{conversationId:"elsewhere",command:["other"]}});
    return;
  }
  notify("turn/completed",{turnId:undefined,turn:{id:"irrelevant",status:"failed"}});
  notify("error",{willRetry:true,error:{message:"Reconnecting 2/5"}});
  notify("item/started",{item});
  if(scenario==="fail"){notify("error",{willRetry:false,error:{message:"Terminal error"}});return complete("failed")}
  notify("thread/tokenUsage/updated",{tokenUsage:{last:{totalTokens:230,outputTokens:50},total:{outputTokens:200},modelContextWindow:3000}});
  notify("item/completed",{item});
  notify("thread/compacted");
  if(scenario==="compact")return complete();
  const quoted=scenario.includes("<reply_to ");
  if(scenario==="chain"||quoted){
    notify("thread/queue/changed");
    notify("item/completed",{item:{type:"agentMessage",id:"one",text:"Ответ один"}});
    complete();
    setTimeout(()=>{
      notify("thread/queue/changed");
      notify("thread/status/changed",{status:{type:"active"}});
      turnId="queued";
      notify("turn/started",{turn:{id:turnId}});
      notify("item/completed",{turnId:"local",item:{type:"agentMessage",id:"stale",text:"Старый ответ"}});
      notify("item/completed",{item:{type:"userMessage",id:"u2",clientId:"second-id",content:[
        {type:"text",text:quoted?${JSON.stringify(quote("two"))}:"Ещё"},{type:"image",url:"data:image/png;base64,private"}]}});
      notify("thread/tokenUsage/updated",{tokenUsage:{last:{totalTokens:245,outputTokens:15},total:{outputTokens:215},modelContextWindow:3000}});
      send({id:"ask",method:"item/tool/requestUserInput",params:{threadId,turnId,itemId:"ask",questions:[{id:" x ",question:"Which?"}]}});
    }, 25);
    return;
  }
  if(scenario==="notices") {
    notify("hook/completed",{run:{entries:[{kind:"warning",text:"Test warning"},{kind:"context",text:"do not show"}]}});
    notify("item/autoApprovalReview/completed",{review:{status:"denied",rationale:"Test review decision"}});
    notify("item/completed",{item:{type:"agentMessage",phase:"final_answer",text:"Actual reply",id:"reply"}});
    notify("item/agentMessage/delta",{itemId:"blank",delta:"  "});
    notify("item/completed",{item:{type:"agentMessage",id:"side",delivery:"async",text:"Notice"}});
    return complete();
  }
  notify("turn/plan/updated",{plan:[{step:"Review",status:"inProgress"}]});
  notify("turn/plan/updated",{plan:[{step:"Review",status:"completed"}]});
  notify("item/completed",{item:{type:"agentMessage",phase:"commentary",text:"Проверяю",id:"p"}});
  send({id:"ask",method:"item/tool/requestUserInput",params:{threadId,turnId,itemId:"ask",questions:[{id:" x ",question:"Which?"}]}});
 }
 if(m.id==="cross") {
   if (m.result?.decision!=="abort")return complete("failed");
   send({method:"execCommandApproval",id:"legacy",params:{conversationId:threadId,command:["echo","ok"]}});
   return;
 }
 if(m.id==="legacy") {
   notify("item/completed",{item:{type:"agentMessage",id:"answer",text:m.result.decision}});
   return complete();
 }
 if(m.id==="ask") {
  if(m.result?.answers?.[" x "]?.answers?.[0]!=="A")return complete("failed");
  notify("model/rerouted",{toModel:"next"});
  notify("item/agentMessage/delta",{itemId:"final",delta:"Готово"});
  notify("item/completed",{item:{type:"agentMessage",phase:"final_answer",text:"Готово",id:"final"}});
  return complete();
 }
});
`;
test(
  "App Server: retry recovery, prompt, status, plan, usage, reroute, manual /compact and terminal failure",
  { timeout: 15000 },
  async (t) => {
    const root = await tmp(t),
      path = process.env.PATH;
    await writeFile(join(root, "codex"), cli, { mode: 0o700 });
    process.env.PATH = root + ":" + path;
    t.after(() => {
      process.env.PATH = path;
    });
    const events: Wire[] = [];
    type HistoryLease = ReturnType<NonNullable<TurnOptions["historyEndpoint"]>>;
    interface Extra extends Pick<TurnOptions, "historyEndpoint"> {
      messages?: Message[];
      inspect?: (frame: Wire) => void;
    }
    async function send(text: string, { historyEndpoint, messages, inspect }: Extra = {}) {
      events.length = 0;
      const res = new EventEmitter() as EventEmitter & AnswerStream;
      res.write = (raw: string) => {
        const e = JSON.parse(raw);
        events.push(e);
        inspect?.(e);
        if (e.approval?.questions) answerCodex(e.approval.id, ["A"]);
        else if (e.approval) decide(e.approval.id, true);
      };
      await runCodex(root, randomUUID(), text, res, {
        historyEndpoint,
        native: {
          messages,
          uid: randomUUID(),
          cwd: root,
          usage: { used: 2500, outputTotal: 180 },
        },
        mode: "ask",
        clientId: randomUUID(),
      });
    }
    await send("browser");
    assert.doesNotMatch(JSON.stringify(events), /browser-complete|private/);
    assert.equal(events.at(-1).text, ":пример");
    assert.equal(events.find((e) => e.delta)?.delta, ":пример");
    assert.ok(events.some((e) => e.activity === "Сверил оформление чата T3"));
    assert.deepEqual(
      events.filter((e) => e.tasks).map((e) => e.tasks.length),
      [1, 2, 1, 0],
    );
    await send("run");
    assert.ok(events.some((e) => russian(e.activity)?.includes("2 из 5")));
    assert.ok(events.some((e) => e.model === "next"));
    assert.equal(events.at(-1).text, "Готово");
    const work = events.at(-1).work;
    assert.equal(work.output, 20);
    assert.deepEqual(
      work.steps.map((s: Step) => s.kind),
      ["compact", "plan", "note"],
    );
    assert.equal(work.steps[0].after, 230);
    assert.equal(work.steps[1].plan[0].status, "completed");
    await send("/compact");
    assert.ok(events.at(-1).workOnly);
    assert.equal(events.at(-1).work.steps.length, 1);
    await send("notices");
    assert.equal(events.at(-1).text, "Actual reply");
    assert.equal(events.at(-1).work.steps.filter((x: Step) => x.kind === "notice").length, 3);
    assert.doesNotMatch(JSON.stringify(events), /do not show/);
    await send("chain");
    assert.equal(events.filter((e) => e.done).length, 1);
    assert.equal(events.find((e) => e.turnDone).text, "Ответ один");
    assert.equal(events.find((e) => e.nextTurn).turnId, "queued");
    assert.deepEqual(events.find((e) => e.queuedInput).queuedInput, {
      clientId: "second-id",
      text: "Ещё",
      images: 1,
    });
    assert.equal(events.at(-1).turnId, "queued");
    assert.equal(events.at(-1).work.output, 15);
    assert.equal(events.at(-1).text, "Готово");
    assert.doesNotMatch(JSON.stringify(events), /Старый ответ|base64|private/);
    const reads: ReturnType<ReadMessage>[] = [];
    let reader: ReadMessage | undefined,
      closed = 0;
    await send(quote("one"), {
      messages: ["one", "two"].map((id) => ({ id, role: "assistant", text: "Ответ " + id })),
      historyEndpoint(read) {
        reader = read;
        return { config: {}, close: () => closed++ } as unknown as HistoryLease;
      },
      inspect(e) {
        if (!reader) return;
        if ((e.turnId === "local" && e.accepted) || e.nextTurn || e.queuedInput)
          reads.push(...["one", "two"].map((message_id) => reader!({ message_id })));
      },
    });
    assert.equal(closed, 1);
    assert.deepEqual(
      (await Promise.all(reads)).map((r) => !r.isError),
      [
        true,
        false, // only the first citation
        false,
        false, // no reads before the queued input arrives
        false,
        true, // only the second citation
      ],
    );
    assert.ok((await reader!({ message_id: "two" })).isError);
    assert.doesNotMatch(JSON.stringify(events), /Ответ one|Ответ two/);
    await send("proposal");
    assert.equal(
      events
        .filter((e) => e.delta)
        .map((e) => e.delta)
        .join(""),
      "## Мой план",
    );
    assert.equal(events.at(-1).text, "## Мой план целиком");
    assert.equal(events.at(-1).item, "proposal");
    await assert.rejects(send("partial-plan"), says(/остановлен/));
    assert.equal(events.at(-1).text, "## Мой план");
    await assert.rejects(send("limits"), says(/Лимит Codex исчерпан. Сброс/));
    assert.equal(events.filter((e) => e.usageChanged).length, 1);
    await send("approve");
    assert.equal(events.at(-1).text, "approved");
    assert.equal(events.filter((e) => e.approval).length, 1);
    assert.doesNotMatch(JSON.stringify(events), /other/);
    await assert.rejects(send("fail"), /Terminal error/);
    assert.equal(events.at(-1).liveSteps[0].status, "failed");
  },
);
