import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Step } from "../../src/shared/types.ts";

// A passive provider update must not replace the latest action with an idle label.
export default async (page: Page) => {
  for (const agent of ["claude", "codex"]) {
    const results = await page.evaluate(async (agent) => {
      const { timeline, turnMeter } = await import("/src/web/chat/work-history.ts");
      const session = agent + "-fixture";
      const list = timeline(session);
      const meter = turnMeter();
      document.body.append(list);
      const actions: Step[] = [
        "Read worker",
        "Read notes",
        "Outline server",
        "List endpoints",
        "Estimate print volume",
      ].map((description) => ({ kind: "command", text: "Запуск команды", description, count: 1 }));
      const render = (activity: string | null, rows = actions) => {
        list.update(rows, session, activity);
        const summary = list.querySelector(".work-group summary");
        meter.show(summary, { start: Date.now() - 386000, output: 20200 });
        return summary!.querySelector("span")!.textContent;
      };
      try {
        const idle = agent === "claude" ? "Изучаю результат" : "Изучаю результат команды";
        const initial = render(idle);
        const group = list.querySelector("details");
        group!.open = true;
        const current = render("Проверяю сборку");
        actions.push({ kind: "read", text: "Чтение файла", description: "Read deployment log" });
        const next = render("Изучаю результат");
        const expanded = group!.open && list.contains(group);
        const labels = [...group!.querySelectorAll("li")].map((n) => n.textContent);
        const timer = group!.querySelector(".turn-meter")!.textContent;
        const standby = render("Думаю");
        const summary = list.querySelector(".work-group summary");
        const clock = (step: { start: number; command?: boolean } | null) => {
          meter.show(summary, {
            start: Date.now() - 206000,
            output: 2000,
            step: step && { command: true, ...step },
          });
          return summary!.querySelector(".turn-meter")!.textContent;
        };
        const clocks = [
          clock({ start: Date.now() - 72000 }),
          clock({ start: Date.now() - 72500, command: false }),
          clock({ start: Date.now() - 3000 }),
          clock(null),
        ];
        const retry = render("Повторяю запрос");
        const plain = render(idle, [
          { kind: "command", text: "Запуск команды" },
          { kind: "search", text: "Поиск в проекте" },
        ]);
        list.update(
          [{ kind: "command", text: "Запуск команды", description: "Check build", failed: true }],
          session,
          idle,
        );
        const failed = list.querySelector(".work-step.failed")!.textContent;
        const history = render(null, [
          { kind: "search", text: "Поиск в проекте" },
          { kind: "command", text: "Запуск команды", count: 5 },
        ]);
        return {
          initial,
          current,
          next,
          expanded,
          labels,
          timer,
          clocks,
          standby,
          retry,
          plain,
          failed,
          history,
        };
      } finally {
        meter.stop();
        list.remove();
      }
    }, agent);
    assert.equal(results.initial, "Estimate print volume", agent);
    assert.equal(results.current, "Проверяю сборку");
    assert.equal(results.next, "Read deployment log");
    assert.ok(results.expanded);
    assert.equal(results.labels.length, 6);
    assert.equal(results.labels.at(-1), results.next);
    assert.match(results.timer, /6 мин .*↓ 20,2k/);
    assert.match(results.clocks[0], /^\(команда 1 мин 12 с · всего\s3 мин 26 с · ↓ 2k токенов\)$/);
    assert.match(results.clocks[1], /^\(шаг 1 мин 12 с · всего/);
    for (const short of results.clocks.slice(2)) assert.match(short, /^\(3 мин 26 с · ↓/);
    assert.equal(results.standby, results.next);
    assert.equal(results.retry, "Повторяю запрос");
    assert.equal(results.plain, "Поиск в проекте");
    assert.equal(results.failed, "Check build · ошибка");
    assert.equal(results.history, "Выполнил 6 команд");
  }
};
