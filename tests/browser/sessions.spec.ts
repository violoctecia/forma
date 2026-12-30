import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Message, SessionView, Step, Task, Wire } from "../../src/shared/types.ts";
import crossGap from "./fixtures/hover.ts";
import { randomUUID } from "node:crypto";
import hintSelection from "./fixtures/hint-selection.ts";

export default async (p: Page) => {
  const ids = ["codex-" + randomUUID(), "claude-" + randomUUID()];
  const sessions = ids.map((id, i) => ({
    id,
    agent: i ? "Claude" : "Codex",
    title: i ? "Ответ Клода" : "Ответ Кодекса",
    project: "Мой проект",
    updated: 50 - i,
  }));
  let rev = 1,
    busy = true,
    activity = "Ищу в проекте";
  let claudeOwner: Partial<SessionView> = { interactive: true, canSend: false },
    takeOver!: { ok?: boolean; error?: string };
  const taken: string[] = [];
  let codexState: Partial<SessionView> = {};
  const started = Date.now() - 79000;
  let tasks: Task[] = [
    { kind: "agent", label: "Исследование проекта", startedAt: started },
    { kind: "agent", label: "Проверка кода", startedAt: started },
    { kind: "terminal", label: "Деплой", number: "12345", startedAt: started },
  ];
  const sends: { data: Wire; path: string }[] = [];
  let release!: () => void;
  const waitForSend = new Promise<void>((resolve) => {
    release = resolve;
  });
  const msgs = ids.map((id, i): Message[] => [
    { role: "user", id: "q", text: "Вопрос" },
    {
      role: "assistant",
      id: "a",
      turnId: "t",
      text: i ? "Первая ветка" : "Сначала **записи**",
      model: i ? "claude-opus-5-5" : "gpt-test",
      effort: i ? "high" : undefined,
      work: {
        durationMs: 44000,
        steps: [
          { kind: "note", text: "Проверяю данные" },
          { kind: "read", text: "Чтение файлов", count: 2 },
        ],
      },
    },
  ]);
  await p.route("**/__forma/**", async (route) => {
    const req = route.request(),
      data = req.postDataJSON();
    const send = (...rows: unknown[]) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: rows.map((x) => JSON.stringify(x) + "\n").join(""),
      });
    if (data.status) return send({ connected: true, sessions: true });
    if (data.action === "list") return send({ sessions, ready: { Claude: true, Codex: true } });
    if (data.action === "credentials") return send({ claude: true });
    if (data.action === "prepare") return send({});
    if (data.action === "take-over") {
      taken.push(data.id);
      if (takeOver.ok) claudeOwner = {};
      return send(takeOver);
    }
    if (data.action === "search") return send({ hits: [{ id: ids[1], snippet: "Первая ветка" }] });
    if (data.action === "read")
      return send({
        rev: String(rev),
        tasks: data.id === ids[0] ? tasks : [],
        busy: data.id === ids[0] && busy,
        activity: data.id === ids[0] && busy ? activity : undefined,
        meter: data.id === ids[0] && busy ? { start: started, output: 2321 } : undefined,
        canSend: true,
        ...(data.id === ids[1] ? claudeOwner : codexState),
        // Older snapshots can still describe two histories. Send directly
        // to the current chat without displaying a selector or forking.
        branches:
          data.id === ids[1]
            ? [
                { id: "active", title: "Основная" },
                { id: "other", title: "Ещё одна" },
              ]
            : undefined,
        usage: data.id === ids[1] ? { used: 130442, window: 1000000 } : undefined,
        ...(String(rev) !== data.rev ? { messages: msgs[ids.indexOf(data.id)] } : {}),
      });
    // The limits in the sidebar are always on.
    if (data.action === "usage") return send({ limits: [] });
    if (data.action === "page") return route.fulfill({ json: {} });
    sends.push({ data, path: new URL(req.url()).pathname });
    const n = ids.indexOf(data.session);
    if (n < 0) return route.abort();
    if (n === 1) await waitForSend;
    rev++;
    const work = {
      durationMs: 65000,
      steps: [{ kind: "command", text: "Запуск тестов" }],
    };
    msgs[n].push(
      { role: "user", id: "q2", text: data.text },
      { role: "assistant", id: "a2", text: "Уже готово", turnId: "t2", work },
    );
    return send(
      { model: n ? "claude-test" : "gpt-test", session: ids[n], delta: "Уже " },
      { item: "a2", text: "Уже готово", work, done: true },
    );
  });
  p.setDefaultTimeout(7500);
  await p.goto(new URL("/#chat=" + ids[0], p.url()).href);
  const pane = p.locator("#chat-" + ids[0]),
    field = pane.locator(".form textarea");
  await pane.locator(".answer strong").waitFor();
  assert.match((await pane.locator(".sync-state").textContent())!, /другом окне/);
  const stage = pane.locator(".work-status");
  assert.equal(await stage.locator("span").innerText(), activity);
  const meter = stage.locator(".turn-meter");
  const firstTick = await meter.innerText();
  assert.match(firstTick, /1 мин .*↓ 2,3k токенов/);
  await p.waitForFunction(
    (first) => document.querySelector<HTMLElement>(".turn-meter")?.innerText !== first,
    firstTick,
  );
  assert.match(await meter.innerText(), /↓ 2,3k токенов/);
  const jobs = pane.getByRole("button", { name: /Активные задачи/ });
  const popup = pane.locator(".task-popup");
  assert.match((await jobs.getAttribute("aria-label"))!, /1 терминал, 2 субагента/);
  assert.doesNotMatch(await jobs.innerText(), /подробнее/);
  const font = (loc: Locator) => loc.first().evaluate((el) => getComputedStyle(el).fontFamily);
  const uiFont = await font(field);
  assert.equal(await font(jobs), uiFont);
  assert.equal(await font(jobs.locator(".task-terminal .task-word")), uiFont);
  assert.equal(await font(jobs.locator(".task-agent .task-word")), uiFont);
  assert.equal(await pane.locator(".pane-heading .task-summary").count(), 0);
  assert.equal(
    await pane.locator(".task-strip .task-mode").count(),
    0,
    "External permissions are unknown",
  );
  const formBox = await pane.locator(".form").boundingBox();
  const lineBox = await jobs.boundingBox();
  assert.ok(lineBox!.y >= formBox!.y + formBox!.height && lineBox!.x === formBox!.x);
  await field.focus();
  await field.press("ArrowDown");
  await popup.waitFor();
  const details = await popup.boundingBox();
  assert.ok(details!.y + details!.height <= formBox!.y && Math.abs(details!.x - lineBox!.x) < 1);
  await p.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  assert.ok(await field.evaluate((el) => document.activeElement === el));
  await field.fill("Мой черновик");
  await field.press("ArrowDown");
  assert.ok(await popup.isHidden());
  await field.fill("");
  await jobs.hover();
  await crossGap(p, jobs, popup);
  await hintSelection(p, popup, popup.locator("li span").first());
  await jobs.click();
  await p.mouse.move(3, 3);
  assert.equal(await popup.locator("li").count(), 3);
  assert.match(await popup.innerText(), /Деплой 12345/);
  assert.match(await popup.locator("time").first().innerText(), /1 мин/);
  // Task status can change without a new transcript revision.
  tasks = tasks.slice(-1);
  await p.waitForFunction(
    () => document.querySelectorAll(".task-popup:popover-open li").length === 1,
  );
  assert.equal(await popup.isVisible(), true);
  await p.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await jobs.focus();
  await jobs.press("Enter");
  await popup.waitFor();
  tasks = [];
  await jobs.waitFor({ state: "hidden" });
  assert.equal(await popup.isVisible(), false);
  await p.waitForFunction((id) => {
    const feed = document.querySelector("#chat-" + id + " .feed");
    return getComputedStyle(feed!).getPropertyValue("--tasks-height") === "0px";
  }, ids[0]);
  assert.ok(
    await stage
      .locator("span")
      .evaluate((el) =>
        el
          .getAnimations({ subtree: true })
          .some((a) => (a as CSSAnimation).animationName === "work-shimmer"),
      ),
  );
  await p.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await stage.locator("span").evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  if (await p.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)) {
    const answer = pane.locator(".answer").first();
    const opacity = () => answer.locator(".tools").evaluate((el) => getComputedStyle(el).opacity);
    await p.mouse.move(1, 1);
    assert.equal(await opacity(), "0");
    await answer.hover();
    await p.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await opacity(), "1");
  }
  await p.emulateMedia({ reducedMotion: "no-preference" });
  activity = "Checking layout";
  await stage.getByText(activity).waitFor();
  assert.equal(await pane.locator(".answer .work-status").count(), 0);
  const toggle = pane.getByRole("button", { name: "Работал 44 с" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  assert.equal(await pane.locator(".work-step").count(), 2);
  assert.equal(await pane.locator(".work-step").last().innerText(), "Чтение файлов × 2");
  await toggle.click();
  assert.equal(await pane.locator(".work-step").count(), 0);
  const liveSteps: Step[] = [
    { kind: "note", text: "Начинаю проверку" },
    { kind: "search", text: "Поиск в проекте" },
    { kind: "command", text: "Запуск команды", count: 5 },
    { kind: "note", text: "Проверяю результат" },
  ];
  msgs[0].push({
    role: "assistant",
    progress: true,
    text: "Проверяю результат",
    work: { steps: liveSteps },
  } as Message);
  rev++;
  const timeline = pane.locator(".live-steps");
  const group = timeline.locator(".work-group");
  await group.getByText("Выполнил 6 команд").waitFor();
  assert.equal(await group.locator("ol").isVisible(), false);
  await group.locator("summary").click();
  assert.deepEqual(await group.locator("li").allTextContents(), [
    "Поиск в проекте",
    "Выполнил 5 команд",
  ]);
  assert.equal(await timeline.locator(".work-note").count(), 2);
  assert.equal(await pane.getByText("Проверяю результат").count(), 1);
  const browser: Step[] = [
    { kind: "note", text: "Сравню один и тот же ответ" },
    { kind: "command", text: "Запуск команды", count: 12 },
    { kind: "browser", text: "Работа в браузере", failed: true },
    { kind: "browser", text: "Работа в браузере", count: 8 },
    { kind: "browser", text: "Работа в браузере", failed: true },
    { kind: "browser", text: "Работа в браузере" },
    { kind: "browser", text: "Работа в браузере", failed: true },
    {
      kind: "browser",
      text: "Работа в браузере",
      count: 2,
      heading: "Сверил оформление чата T3",
      browserDone: true,
    },
    { kind: "note", text: "Нашёл расхождение" },
  ];
  msgs[0].at(-1)!.work!.steps = browser;
  rev++;
  await group.getByText("Сверил оформление чата T3").waitFor();
  assert.equal(await timeline.locator(":scope > li").count(), 3);
  assert.equal(await group.locator(".failed").count(), 3);
  assert.equal(await group.evaluate((g: HTMLDetailsElement) => g.open), true);
  await group.locator("summary").click();
  assert.equal(await group.locator(".failed:visible").count(), 0);
  msgs[0].pop();
  await field.fill("Черновик");
  await field.press("Enter");
  assert.equal(sends.length, 0);
  await pane.locator("strong").selectText();
  await pane.locator(".selection-reply").waitFor();
  msgs[0][1].receivedAt = "2026-12-20T02:01:00Z"; // Rebuild the selected DOM node.
  msgs[0].push(
    { role: "user", id: "q3", text: "Другой клиент" },
    {
      role: "assistant",
      id: "a3",
      text: "Изменение",
      turnId: "t3",
      work: { steps: liveSteps, durationMs: 9000 },
    },
  );
  busy = false;
  rev++;
  await pane.getByText("Изменение", { exact: true }).waitFor();
  assert.equal(await stage.count(), 0);
  assert.equal(await pane.locator(".turn-meter").count(), 0);
  assert.equal(await timeline.count(), 0);
  assert.equal(await p.evaluate(() => getSelection()!.toString()), "записи");
  await pane.locator(".selection-reply").waitFor();
  const finished = pane.getByRole("button", { name: "Работал 9 с" });
  assert.equal(await finished.getAttribute("aria-expanded"), "false");
  await finished.click();
  assert.equal(await pane.locator(".work-note").count(), 2);
  await finished.click();
  assert.equal(await field.inputValue(), "Черновик");
  assert.equal(await pane.locator(".answer").count(), 2);
  assert.ok(await pane.locator(".send").isEnabled());
  await p.keyboard.press("Escape");
  await p.locator(".shortcuts button").nth(1).click();
  await p.getByLabel("Найти чат или сообщение").fill("ветка");
  await p.getByRole("option").first().click();
  const other = p.locator("#chat-" + ids[1]);
  await other.getByText("Первая ветка", { exact: true }).waitFor();
  assert.equal(await other.locator(".history-branch").count(), 0);
  assert.equal(await other.locator(".task-summary:visible").count(), 0);
  assert.doesNotMatch(await other.locator(".form").innerText(), /ветк|форк/i);
  assert.equal(await other.locator(".choose-model .picked-name").textContent(), "Opus 5.5");
  assert.equal(await other.locator(".choose-model .picked-level").textContent(), "Высокий");
  assert.match(
    (await other.locator(".usage").getAttribute("aria-label"))!,
    /^Контекст занят на 13 % \(130,4 тыс\. из 1 млн токенов\)$/,
  );
  const beforeClaude = String(rev);
  const draft = other.locator(".form textarea");
  const notice = other.locator(".session-notice");
  const toggleNotice = notice.locator("summary");
  await toggleNotice.waitFor();
  assert.ok(await other.locator(".sync-state").isHidden());
  assert.equal(await draft.getAttribute("placeholder"), "Написать черновик…");
  await toggleNotice.press("Enter");
  await draft.fill("Второе сообщение");
  await draft.press("Enter");
  assert.ok(await other.locator(".send").isDisabled());
  const take = notice.locator(".session-take");
  assert.equal(await take.innerText(), "Закрыть и продолжить");
  assert.equal(await font(toggleNotice), uiFont);
  // A terminal that stays open leaves the draft and the lock alone.
  takeOver = { error: "Claude Code не закрылся" };
  await take.click();
  await p.getByText("Claude Code не закрылся").waitFor();
  assert.equal(await take.innerText(), "Закрыть и продолжить");
  assert.equal(taken.length, 1);
  // Owner changes don't require a new message or transcript revision.
  claudeOwner = {
    interactive: true,
    busy: true,
    canSend: false,
    tasks: [
      { kind: "terminal", label: "Терминал" },
      { kind: "terminal", label: "Терминал" },
      { kind: "waiting", count: 2 },
    ],
  };
  await notice.getByText("Claude Code отвечает в терминале").waitFor();
  await other.getByRole("button", { name: /2 терминала, 2 агента/ }).hover();
  await other.getByText("2 агента ждут ввода в других сессиях").waitFor();
  // Asked during an answer, it closes the terminal only afterwards.
  takeOver = { ok: true };
  // The list of tasks covers the button until the pointer leaves it.
  await p.mouse.move(5, 5);
  await other.getByText("2 агента ждут ввода в других сессиях").waitFor({ state: "hidden" });
  await take.click();
  assert.match(await take.innerText(), /Жду конца ответа/);
  await take.click();
  assert.equal(await take.innerText(), "Продолжить, когда ответит");
  await take.click();
  assert.equal(taken.length, 1);
  claudeOwner = { interactive: true, busy: false, canSend: false };
  await notice.waitFor({ state: "hidden" });
  assert.equal(taken.length, 2);
  assert.equal(await draft.inputValue(), "Второе сообщение");
  assert.ok(await other.locator(".send").isEnabled());
  claudeOwner = { interactive: true, background: true, canSend: false };
  await notice.getByText("Claude Code работает в фоне").waitFor();
  await toggleNotice.click();
  assert.equal(await notice.locator("code").textContent(), "/stop");
  assert.match(await font(notice.locator("code")), /monospace/);
  claudeOwner = {};
  await notice.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "Второе сообщение");
  assert.equal(await draft.getAttribute("placeholder"), "Ответить…");
  assert.ok(await other.locator(".send").isEnabled());
  assert.equal(sends.length, 0);
  await other.locator(".send").click();
  await other.locator(".work-status").getByText("Думаю").waitFor();
  assert.equal(await other.locator(".streaming:visible").count(), 0);
  assert.match(await other.locator(".turn-meter").innerText(), /^\(\d+ с\)$/);
  release();
  await other.getByText("Уже готово", { exact: true }).waitFor();
  await other.getByRole("button", { name: "Работал 1 мин 5 с" }).waitFor();
  assert.equal(await other.locator(".work-status").count(), 0);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].path, "/__forma/claude");
  assert.equal(sends[0].data.session, ids[1]);
  assert.ok(!("branch" in sends[0].data) && !("fork" in sends[0].data));
  assert.equal(sends[0].data.rev, beforeClaude);
  assert.equal(sends[0].data.text, "Второе сообщение");
  await p.reload();
  await other.getByText("Уже готово", { exact: true }).waitFor();
  await other.getByRole("button", { name: "Работал 1 мин 5 с" }).waitFor();
  assert.equal(await other.locator(".answer").count(), 2);
  assert.equal(
    await p.evaluate(() => localStorage.getItem("forma.demo.v1")!.includes("Первая ветка")),
    false,
  );
  await p.locator('[data-id="' + ids[0] + '"]').click();
  await pane.getByText("Изменение", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), "Черновик");
  await field.press("Enter");
  await pane.getByText("Уже готово", { exact: true }).waitFor();
  assert.equal(sends[1].path, "/__forma/codex");
  assert.equal(sends[1].data.session, ids[0]);
  assert.equal(sends[1].data.text, "Черновик");
  // The owner died mid-answer: say so and let the conversation go on.
  codexState = { busy: false, interrupted: true };
  await pane.locator(".sync-state").getByText("Codex не завершил ответ").waitFor();
  await field.fill("Продолжай");
  assert.equal(
    await pane.getByRole("button", { name: "Отправить в Codex", exact: true }).isEnabled(),
    true,
  );
  await field.fill("");
  console.log(
    "OK — two native sessions, live updates, selection, draft, locks, search, resume and reload",
  );
};
