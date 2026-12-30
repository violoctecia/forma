import test from "node:test";
import assert from "node:assert/strict";
import { codexActivity, claudeActivity } from "../../src/server/sessions/activity.ts";
import {
  beginWork,
  claudeStep,
  codexStep,
  codexCommentary,
} from "../../src/server/sessions/work-log.ts";
import { russian } from "./russian.ts";

test("Claude public descriptions survive grouping without copying commands", () => {
  const work = beginWork(new Date().toISOString());
  const bash = (description: string) => ({
    type: "tool_use",
    name: "Bash",
    input: { description, command: "hidden-command" },
  });
  const first = "Run Codex 6.3 astra review of approval fix";
  assert.equal(claudeActivity(bash(first)), first);
  for (const title of [first, first, "Inspect results"]) claudeStep(work, bash(title));
  assert.deepEqual(
    work.steps.map((s) => [s.description, s.count]),
    [
      [first, 2],
      ["Inspect results", 1],
    ],
  );
  assert.equal(russian(claudeActivity(bash("Run hidden-command"))), "Выполняю команду");
  assert.equal(russian(claudeActivity(bash("token=hidden"))), "Выполняю команду");
  assert.doesNotMatch(JSON.stringify(work), /hidden/);
});

test("Codex uses the public browser title, retains completion, and classifies shell actions", () => {
  const work = beginWork(new Date().toISOString());
  const title = "Нахожу управление типографикой T3";
  const item = {
    type: "McpToolCall",
    server: "cua_repl",
    tool: "js",
    arguments: { title, code: "hidden" },
  };
  assert.equal(codexActivity(item, false), title);
  codexStep(work, item);
  codexCommentary(work, '::browser-complete{title="Сверил оформление открытого чата T3"}');
  assert.equal(work.steps[0].description, title);
  assert.equal(work.steps[0].heading, "Сверил оформление открытого чата T3");
  assert.doesNotMatch(JSON.stringify(work), /hidden/);
  assert.equal(
    russian(codexActivity({ ...item, server: "other" }, false)),
    "Работаю с инструментом",
  );
  const shell = { type: "commandExecution", command: ["sh", "-c", "cd project && npm test"] };
  assert.equal(russian(codexActivity(shell, false)), "Запускаю тесты");
  assert.equal(
    russian(codexActivity({ ...shell, commandActions: [{ type: "read" }] }, false)),
    "Изучаю файлы",
  );
  assert.equal(codexActivity({ ...shell, description: "Check changes" }, false), "Check changes");
});

test("Codex heading before the first opaque command applies once and respects commentary boundaries", () => {
  const work = beginWork(new Date().toISOString());
  const heading = {
    type: "Reasoning",
    summary_text: ["**Настройка очереди**"],
    content: ["hidden"],
  };
  const cmd = { type: "CommandExecution", command: "hidden" };
  codexStep(work, heading);
  assert.equal(codexActivity(cmd, false, work), "Настройка очереди");
  codexStep(work, cmd);
  assert.equal(work.steps[0].description, "Настройка очереди");
  assert.equal(russian(codexActivity(cmd, false, work)), "Выполняю команду");
  codexStep(work, heading);
  codexCommentary(work, "Проверил");
  assert.equal(russian(codexActivity(cmd, false, work)), "Выполняю команду");
  assert.doesNotMatch(JSON.stringify(work), /hidden/);
});
