import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Message, SessionView, Step } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  const id = "codex-" + randomUUID();
  await p.route("**/__forma/**", (route) => route.abort());
  await p.addInitScript((id) => {
    const orig = window.fetch,
      enc = (data: unknown) => new TextEncoder().encode(JSON.stringify(data) + "\n");
    const item: Step = {
      kind: "compact",
      text: "Контекст сжат",
      status: "completed",
      before: 244147,
      after: 81688,
      count: 1,
    };
    const steps: Step[] = [
      { kind: "command", text: "Запуск команды", count: 2 },
      item,
      { kind: "web", text: "Поиск в интернете", count: 1 },
    ];
    const messages: Message[] = [
      { role: "user", id: "u1", text: "Сверь историю работы" },
      {
        role: "assistant",
        id: "a1",
        model: "gpt-a",
        effort: "high",
        text: "История восстановлена.",
        work: { durationMs: 62000, steps, output: 105 },
      },
    ];
    const snapshot: SessionView = {
      rev: "1",
      canSend: true,
      model: "gpt-a",
      effort: "high",
      serviceTier: "priority",
      writer: true,
      usage: { used: 81688, window: 258400 },
    };
    localStorage.setItem("forma.appearance.v1", JSON.stringify({ palette: "ocean", mode: "dark" }));
    window.fetch = async (url, opts) => {
      if (!String(url).startsWith("/__forma/")) return orig(url, opts);
      const d = JSON.parse(opts!.body as string),
        respond = (x: unknown) => new Response(enc(x));
      // Some local proxies return a single JSON value without a final LF.
      if (d.status) return new Response(JSON.stringify({ connected: true, sessions: true }));
      if (d.action === "list")
        return respond({
          ready: { Codex: true },
          sessions: [
            {
              id,
              agent: "Codex",
              project: "Тест",
              title: "История Codex",
              updated: 1,
            },
          ],
        });
      if (d.action === "usage") {
        const counts = (window.limitReads ??= {});
        counts[d.agent] = (counts[d.agent] || 0) + 1;
        return respond({
          limits: [
            {
              minutes: 10080,
              used: d.agent === "Codex" ? 20 + counts.Codex : 10,
            },
          ],
        });
      }
      if (d.action === "credentials")
        return respond({
          models: [
            {
              id: "gpt-a",
              name: "GPT-A",
              fast: true,
              efforts: ["high"],
              effort: "high",
              default: true,
            },
          ],
        });
      if (d.action === "read")
        return respond({
          ...snapshot,
          writer: !window.unlocked,
          messages: d.rev === snapshot.rev ? undefined : messages,
        });
      if (d.action === "codex-answer") {
        window.result = d;
        window.push({ approvalClosed: d.id });
        return respond({ ok: true });
      }
      if (d.action) return respond({ items: [] });
      if (d.text === "/compact") {
        snapshot.rev = "3";
        messages.push({
          role: "assistant",
          id: "work:t",
          turnId: "t",
          workOnly: true,
          text: "",
          work: { steps: [item] },
        });
        return new Response(
          enc({
            done: true,
            workOnly: true,
            work: { steps: [item] },
            text: "Контекст сжат.",
          }),
        );
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            window.push = (data) => {
              controller.enqueue(enc(data));
              if (data.done) {
                messages.push(
                  { role: "user", id: "u2", text: d.text },
                  {
                    role: "assistant",
                    id: data.item || "a2",
                    proposal: data.proposal,
                    model: "gpt-a",
                    text: data.text!,
                    work: data.work,
                  },
                );
                snapshot.rev = String(Number(snapshot.rev) + 1);
                controller.close();
              }
            };
            window.push({
              turnId: "2",
              model: "gpt-a",
              accepted: true,
              session: id,
              liveSteps: [
                {
                  kind: "compact",
                  status: "running",
                  text: "Сжатие контекста",
                  count: 1,
                },
              ],
              activity: "Сжимаю контекст",
            });
          },
        }),
      );
    };
  }, id);
  await p.goto(new URL("/#chat=" + id, p.url()).href);
  const chat = p.locator("#chat-" + id);
  const input = chat.locator(".form > textarea");
  const history = chat.locator(".work-history").first();
  const rows = chat.locator(".work-compact:visible");
  await history.waitFor();
  assert.match((await chat.locator(".choose-model").getAttribute("aria-label"))!, /Быстрый режим/);
  const label = async () => (await rows.first().innerText()).replace(/[\u00a0\u202f]/g, " ");
  assert.match(await label(), /244 147 → 81 688 токенов/);
  await history.locator(".work-toggle").click();
  assert.equal(await rows.count(), 1);
  assert.equal(await history.locator("ol:not(.work-milestones) > .work-step:visible").count(), 3);
  await history.locator(".work-toggle").click();
  assert.equal(await rows.count(), 1);
  await chat.locator(".choose-model").click();
  await p.getByRole("radio", { name: "Обычная", exact: true }).click();
  await chat.locator(".writer-note").waitFor();
  await p.getByRole("radio", { name: "Быстрая", exact: true }).click();
  assert.equal(await chat.locator(".writer-note").count(), 0);
  assert.ok(await chat.locator(".usage").isVisible());
  await p.keyboard.press("Escape");
  await p.evaluate(() => {
    window.unlocked = true;
    window.dispatchEvent(new Event("focus"));
  });
  await chat.getByLabel("Отправить в Codex", { exact: true }).waitFor();
  await input.fill("Уточни");
  await input.press("Enter");
  await chat.locator(".work-compact[data-state=running]").waitFor();
  assert.equal(await chat.locator(".work-status:visible").count(), 1);
  assert.match(await rows.last().innerText(), /Сжатие контекста/);
  await input.fill("Черновик");
  await p.evaluate(() =>
    window.push({
      approval: {
        id: "q1",
        questions: [
          {
            header: "Источник",
            question: "Какой чат?",
            options: [
              { label: "Первый", description: "<strong>В истории</strong>" },
              { label: "Второй" },
            ],
          },
          { header: "Комментарий", question: "Что именно?", options: [] },
        ],
      },
    }),
  );
  const panel = chat.locator(".codex-input");
  await panel.waitFor();
  assert.equal(await panel.locator(".codex-option strong").count(), 0);
  assert.ok(await panel.getByText("Далее").isDisabled());
  await panel.getByText("Первый", { exact: true }).click();
  await panel.getByText("Далее").click();
  await panel.locator("input").fill("Только последний ответ");
  await panel.getByText("Назад").click();
  assert.equal(await panel.locator(".codex-option").first().getAttribute("aria-pressed"), "true");
  await panel.getByText("Далее").click();
  assert.equal(await panel.locator("input").inputValue(), "Только последний ответ");
  await panel.getByText("Ответить", { exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  assert.deepEqual(await p.evaluate(() => window.result), {
    action: "codex-answer",
    id: "q1",
    answers: ["Первый", "Только последний ответ"],
  });
  assert.equal(await input.inputValue(), "Черновик");
  await p.evaluate(() =>
    window.push({
      done: true,
      text: "Принято.",
      work: {
        durationMs: 3100,
        steps: [
          {
            kind: "compact",
            status: "completed",
            text: "Контекст сжат",
            before: 41000,
            after: 32000,
            count: 1,
          },
          {
            kind: "plan",
            text: "План",
            plan: [{ text: "Сверить источники", status: "completed" }],
          },
        ],
      },
    }),
  );
  await chat.getByText("Принято.").waitFor();
  await chat.locator(".work-compact[data-state=running]").waitFor({ state: "detached" });
  assert.equal(await rows.count(), 2);
  await chat.locator(".work-toggle").last().click();
  await chat.locator(".work-plan summary").click();
  await chat.getByText("Сверить источники").waitFor();
  await input.fill("/compact");
  await input.press("Escape");
  await chat.locator(".send").click();
  await chat.locator(".work-compact:visible").nth(2).waitFor();
  assert.equal(await chat.locator(".question").count(), 2);
  assert.equal(await chat.getByText("Контекст сжат.", { exact: true }).count(), 0);
  assert.equal(await chat.locator(".streaming").count(), 0);
  assert.equal(await rows.count(), 3);
  await input.fill("Пришли план");
  await input.press("Enter");
  await chat.locator(".work-compact[data-state=running]").waitFor();
  await p.evaluate(() =>
    window.push({
      model: "gpt-a",
      proposal: true,
      delta: "## Первый шаг",
      item: "plan-a",
      liveSteps: [],
    }),
  );
  await chat.locator(".streaming").getByText("Первый шаг").waitFor();
  await p.locator('.subscription-ring[data-agent="Codex"]').click();
  const limits = p.locator(".subscription-popup .sub-section").first();
  await limits.getByText("79%").waitFor();
  await p.evaluate(() => window.push({ usageChanged: true }));
  await limits.getByText("78%").waitFor();
  assert.deepEqual(await p.evaluate(() => window.limitReads), {
    Codex: 2,
    Claude: 1,
  });
  await p.keyboard.press("Escape");
  await p.evaluate(() =>
    window.push({
      done: true,
      item: "plan-a",
      proposal: true,
      text: "## Первый шаг\n\nСравнить ответы",
    }),
  );
  await chat.getByText("Сравнить ответы").waitFor();
  await chat.locator(".streaming").waitFor({ state: "detached" });
  assert.equal(await chat.getByText("Первый шаг").count(), 1);
  assert.equal(await chat.locator(".answer").last().getAttribute("data-message-id"), "plan-a");
  console.log(
    "OK — compaction, streaming plans, live limits, questions, preserved draft, native fast mode",
  );
};
