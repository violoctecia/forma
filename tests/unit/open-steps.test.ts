import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  toolStart,
  toolEnd,
  toolsAway,
  toolBack,
  whileAsking,
  openStep,
  stepReporter,
  type OpenStep,
} from "../../src/server/sessions/open-steps.ts";
import { sessionIndex } from "../../src/server/sessions/session-index.ts";
import type { Message } from "../../src/shared/types.ts";
import { russian } from "./russian.ts";

test("The awaited action is the oldest open one and never a question, an approval or a background command", async () => {
  const work = {},
    frames: (OpenStep | null)[] = [],
    report = stepReporter((f) => frames.push(f.step));
  report(work);
  toolStart(work, "ask", "AskUserQuestion", 1);
  assert.equal(openStep(work), undefined);
  toolStart(work, "a", "Bash", 10);
  toolStart(work, "b", "Read", 20);
  report(work);
  report(work);
  toolEnd(work, "a");
  report(work);
  assert.deepEqual(openStep(work), { start: 20, command: false });
  toolEnd(work, "b");
  report(work);
  assert.deepEqual(frames, [{ start: 10, command: true }, { start: 20, command: false }, null]);
  toolStart(work, "bg", "commandExecution", 30);
  toolsAway(work);
  assert.equal(openStep(work), undefined);
  toolBack(work, "bg");
  assert.equal(openStep(work)!.start, 30);
  const allowed = await whileAsking(
    work,
    "bg",
    async () => {
      assert.equal(openStep(work), undefined);
      return true;
    },
    () => 90,
  );
  assert.equal(allowed, true);
  assert.equal(openStep(work)!.start, 90);
});

test("Claude keeps the steps of a cut answer, says how it ended and times the open command", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "forma-cut-"));
  const uid = randomUUID(),
    chat = "claude-" + uid;
  const project = join(root, "projects", root.replace(/[^a-zA-Z0-9]/g, "-"));
  const file = join(project, uid + ".jsonl");
  await mkdir(project, { recursive: true });
  const endings: Record<number, string> = {},
    asked = Date.parse("2026-12-29T10:00:01Z");
  const index = sessionIndex(join(root, "cache"), {
    claudeHome: root,
    codexHome: root,
    listCodex: async () => [],
    ending: (id, at) => (id === chat ? endings[at!] : undefined),
  });
  t.after(async () => {
    index.close();
    await rm(root, { recursive: true, force: true });
  });
  let clock = Date.parse("2026-12-29T10:00:00Z"),
    parent: string | null = null;
  const record = (id: string, type: string, content: unknown, extra = {}, meta = {}) => {
    const row =
      JSON.stringify({
        uuid: id,
        parentUuid: parent,
        sessionId: uid,
        type,
        cwd: root,
        entrypoint: "sdk-ts",
        timestamp: new Date((clock += 1000)).toISOString(),
        message: { role: type, content, ...extra },
        ...meta,
      }) + "\n";
    parent = id;
    return row;
  };
  const typed = { promptSource: "typed" };
  const call = (id: string, name: string, message: string) =>
    record("call-" + id, "assistant", [{ type: "tool_use", id, name, input: {} }], {
      id: message,
      stop_reason: "tool_use",
    });
  const result = (id: string) =>
    record("result-" + id, "user", [{ type: "tool_result", tool_use_id: id, content: "secret" }]);
  const notices = (m?: Message) =>
    m!.work!.steps.filter((s) => s.kind === "notice").map((s) => russian(s.text));

  await writeFile(
    file,
    record("q1", "user", "Проверь", {}, typed) +
      call("t1", "Bash", "m1") +
      call("t2", "Read", "m1"),
  );
  const busy = await index.resolve(chat, undefined, true);
  assert.deepEqual(busy.meter!.step, { start: Date.parse("2026-12-29T10:00:02Z"), command: true });
  assert.equal(busy.messages!.at(-1)!.progress, true);
  await appendFile(file, result("t1"));
  assert.equal((await index.resolve(chat, busy.rev, true)).meter!.step!.command, false);
  await appendFile(file, result("t2"));
  const open = await index.resolve(chat, undefined, true);
  assert.equal(open.meter!.step, undefined);

  // The turn dies: the journal stays the same, the chat must still get its steps.
  const cut = await index.resolve(chat, open.rev);
  assert.equal(cut.interrupted, true);
  assert.notEqual(cut.rev, open.rev);
  assert.equal(cut.messages!.at(-1)!.workOnly, true);
  assert.deepEqual(notices(cut.messages!.at(-1)), ["Ответ прерван"]);
  assert.equal(cut.meter, undefined);
  for (const [reason, text, failed] of [
    ["stopped", "Ответ остановлен", false],
    ["closed", "Ответ прерван. Forma закрылась или перезапустилась", false],
    ["error", "Ответ прерван из-за ошибки", true],
    ["Лимит исчерпан", "Ответ прерван. Лимит исчерпан", true],
    ["Ответ оборвался", "Ответ оборвался", true],
    ["", "Ответ прерван", false],
  ] as const) {
    endings[asked] = reason;
    const last = (await index.resolve(chat)).messages!.at(-1)!.work!.steps.at(-1);
    assert.deepEqual([russian(last!.text), last!.failed], [text, failed]);
  }
  endings[asked] = "stopped";
  assert.equal((await index.resolve(chat, cut.rev)).messages, undefined);
  // Another window resumes the same turn.
  const again = await index.resolve(chat, cut.rev, true);
  assert.equal(again.rev, open.rev);
  assert.equal(again.messages!.at(-1)!.progress, true);

  // The next question closes the turn. A queued one does not interrupt anything.
  await appendFile(
    file,
    record("q2", "user", "Продолжай", {}, typed) +
      call("t3", "Bash", "m2") +
      result("t3") +
      record("q3", "user", "И ещё", {}, { promptSource: "queued" }) +
      call("t4", "Bash", "m3") +
      record("stop", "user", "[Request interrupted by user for tool use]") +
      record("q4", "user", "Стоп", {}, typed) +
      record("stop2", "user", "[Request interrupted by user]") +
      record("q5", "user", "Итог?", {}, typed) +
      call("t5", "Read", "m4") +
      result("t5") +
      record("a", "assistant", [{ type: "text", text: "Готово" }], {
        id: "m5",
        stop_reason: "end_turn",
        model: "opus",
      }),
  );
  const done = await index.resolve(chat);
  const rows = done.messages!.filter((m) => m.role === "assistant");
  assert.deepEqual(rows.map(notices), [
    ["Ответ остановлен"],
    [],
    ["Ответ остановлен"],
    ["Ответ остановлен"],
    [],
  ]);
  assert.equal(rows[0].work!.steps[0].kind, "command");
  assert.equal(rows.at(-1)!.text, "Готово");
  assert.equal(done.interrupted, false);
  // Stopped before the first step: there is still something to say.
  await appendFile(file, record("q6", "user", "Ещё", {}, typed));
  const silent = await index.resolve(chat);
  assert.equal(silent.messages!.at(-1)!.role, "user");
  endings[clock] = "stopped";
  const said = await index.resolve(chat, silent.rev);
  assert.notEqual(said.rev, silent.rev);
  assert.deepEqual(notices(said.messages!.at(-1)), ["Ответ остановлен"]);
  assert.doesNotMatch(JSON.stringify(done), /secret/);
});
