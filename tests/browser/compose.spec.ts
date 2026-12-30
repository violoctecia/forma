import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Message, Wire } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  const source = "codex-" + randomUUID(),
    sends: Wire[] = [];
  const base = {
    agent: "Codex",
    project: "Тест",
    title: "Текущий чат",
    updated: 1,
  };
  const sessions = [{ ...base, id: source }];
  const messages: Message[] = [
    { role: "user", text: "давай", id: "q" },
    {
      role: "assistant",
      id: "a",
      receivedAt: "2026-12-19T08:07:00Z",
      model: "gpt-a",
      effort: "low",
      text: '**Готово** :codex-annotation{index="1" id="unknown"}',
    },
  ];
  const models = ["gpt-a", "gpt-b"].map((id, i) => ({
    id,
    name: id,
    default: !i,
    effort: "low",
    efforts: i ? ["low", "high"] : ["low", "medium"],
    fast: true,
    images: true,
  }));
  let rev = 1,
    locked = true,
    fail = false;
  await p.route("**/__forma/**", async (r) => {
    const d = r.request().postDataJSON();
    const ok = (...data: unknown[]) =>
      r.fulfill({
        contentType: "application/x-ndjson",
        body: data.map((row) => JSON.stringify(row) + "\n").join(""),
      });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "prepare") return ok({});
    if (d.action === "list") return ok({ sessions, ready: { Codex: true, Claude: true } });
    if (d.action === "credentials")
      return ok({
        models,
        limits: [{ used: 12, minutes: 10080, reset: 1798339643 }],
        claude: true,
      });
    if (d.action === "read")
      return ok({
        writer: d.id === source && locked,
        branches: [{ id: "now" }, { id: "archived" }],
        busy: false,
        canSend: true,
        model: "gpt-a",
        effort: "low",
        usage: { used: 250, window: 1000, input: 210, output: 40, cached: 123 },
        rev: String(rev),
        messages: d.rev === String(rev) ? undefined : messages,
      });
    if (d.action === "usage") return ok({ limits: [] });
    if (d.action === "page") return r.fulfill({ json: {} });
    sends.push(d);
    if (fail) return r.fulfill({ status: 409 });
    if (d.queue) return ok({ queued: d.clientId, done: true });
    return ok(
      { session: source, model: "gpt-b", effort: "high" },
      { item: "b", done: true, text: "Ответ" },
    );
  });
  p.setDefaultTimeout(8000);
  await p.goto(new URL("/#chat=" + source, p.url()).href);
  const pane = p.locator("#chat-" + source),
    box = pane.locator("textarea"),
    img = pane.locator(".tokens img");
  await pane.locator(".model").waitFor();
  await pane.locator("strong").waitFor();
  assert.equal((await pane.locator(".answer .text").innerText()).trim(), "Готово");
  assert.equal(
    await pane.locator(".answer-meta").innerHTML(),
    await pane.locator(".choose-model .model-label").innerHTML(),
  );
  const time = pane.locator(".answer-time");
  assert.equal(await time.getAttribute("datetime"), "2026-12-19T08:07:00.000Z");
  assert.equal(
    await time.innerText(),
    await time.evaluate((node: HTMLTimeElement) =>
      new Date(node.dateTime).toLocaleTimeString("ru-RU", { timeStyle: "short" }),
    ),
  );
  const surface = pane.locator(".form");
  await box.focus();
  assert.equal(await pane.locator(".writer-note").count(), 0);
  assert.match((await pane.locator(".send").getAttribute("data-tip"))!, /В очередь Codex/);
  await p.waitForFunction((id) => {
    const pane = document.getElementById("chat-" + id);
    const rect = (selector: string) => pane!.querySelector(selector)!.getBoundingClientRect();
    const card = rect(".form"),
      article = rect(".answer");
    return (
      Math.abs(card.left - article.left) < 1 &&
      Math.abs(card.right - article.right) < 1 &&
      Math.abs(card.right - rect(".user").right) < 1 &&
      rect(".feed").bottom > card.bottom
    );
  }, source);
  assert.ok(
    await surface.evaluate((el: HTMLElement) => {
      const style = getComputedStyle(el);
      return el.offsetHeight === 96 && style.borderWidth === "0px" && style.outlineStyle === "none";
    }),
  );
  assert.match(await surface.evaluate((el) => getComputedStyle(el).backdropFilter), /blur/);
  // Blur alone is invisible if either the tint is opaque or the feed
  // ends above the composer. Check both with a growing draft.
  assert.ok(
    await surface.evaluate((el) => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx!.fillStyle = getComputedStyle(el).backgroundColor;
      ctx!.fillRect(0, 0, 1, 1);
      const alpha = ctx!.getImageData(0, 0, 1, 1).data[3];
      const reduced = matchMedia("(prefers-reduced-transparency: reduce)").matches;
      return Math.abs(alpha - 255 * (reduced ? 0.75 : 0.68)) <= 1;
    }),
  );
  await box.fill("Первая\nВторая");
  assert.equal(await surface.evaluate((el: HTMLElement) => el.offsetHeight), 96);
  await box.fill("Строка\n".repeat(5));
  await p.waitForFunction((id) => {
    const chat = document.getElementById("chat-" + id);
    const card = chat!.querySelector(".form")!.getBoundingClientRect();
    const feed = chat!.querySelector(".feed")!.getBoundingClientRect();
    return card.height > 140 && feed.bottom >= card.bottom - 12;
  }, source);
  await box.fill("");
  assert.equal(await pane.locator(".choose-model .picked-name").textContent(), "a");
  assert.equal(await pane.locator(".choose-model svg").count(), 1);
  assert.equal(
    await pane
      .locator(".choose-model .picked-level")
      .evaluate((el) => getComputedStyle(el, "::before").content),
    "none",
  );
  const [picker] = await Promise.all([
    p.waitForEvent("filechooser"),
    pane.locator(".attach").click(),
  ]);
  assert.equal(picker.isMultiple(), true);
  assert.equal(await p.locator(".context-options").count(), 0);
  await picker.setFiles([]);
  const context = pane.locator(".usage");
  assert.equal(await pane.locator(".bar .usage + .choose-model").count(), 1);
  const ring = await context.boundingBox();
  const model = await pane.locator(".choose-model").boundingBox();
  const modelHint = await pane.locator(".choose-model").getAttribute("data-tip");
  assert.match(modelHint!, /^gpt-a[^\n]*\n[^\n]+$/);
  assert.ok(ring!.x + ring!.width <= model!.x && model!.x - ring!.x - ring!.width < 8);
  assert.equal(await context.innerText(), "");
  assert.ok(await context.locator("i").isVisible());
  assert.equal(await pane.locator(".bar .folder").count(), 0);
  const expectedContext = /^Контекст занят на 25 % \(250 из 1 тыс\. токенов\)$/;
  assert.match((await context.getAttribute("aria-label"))!, expectedContext);
  assert.equal(await pane.locator(".quota").count(), 0);
  assert.equal(await context.getAttribute("aria-haspopup"), "dialog");
  // A previous tooltip near the right edge must not narrow the context hint.
  await p.locator("#tip").evaluate((el) => {
    el.style.left = innerWidth - 60 + "px";
  });
  await context.hover();
  const contextPopup = p.getByRole("dialog", { name: "Контекст чата" });
  await contextPopup.waitFor();
  assert.doesNotMatch(await p.locator("#tip").innerText(), /Неделя|подписк|Вход|Выход|кеш|расход/i);
  const [percent, amount, limit] = await contextPopup
    .locator(".context-values > strong")
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()));
  assert.equal(percent.y, amount.y);
  assert.equal(amount.y, limit.y);
  assert.ok(await contextPopup.getByRole("button", { name: "Сжать контекст" }).isDisabled());
  await box.fill("Тест с фото");
  const paste = () =>
    box.evaluate((e) => {
      const canvas = document.createElement("canvas");
      const raw = atob(canvas.toDataURL().split(",")[1]);
      const data = new DataTransfer();
      data.items.add(
        new File([Uint8Array.from(raw, (c) => c.charCodeAt(0))], "clipboard.png", {
          type: "image/png",
        }),
      );
      e.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  await paste();
  await img.waitFor();
  await img.click();
  await p.locator("dialog img").waitFor();
  await p.keyboard.press("Escape");
  await pane.getByLabel("Убрать изображение").click();
  assert.equal(await img.count(), 0);
  await paste();
  await img.waitFor();
  await p.waitForTimeout(170);
  await p.reload();
  await img.waitFor();
  assert.equal(await box.inputValue(), "Тест с фото");
  assert.ok(!(await p.evaluate(() => localStorage.getItem("forma.demo.v1")!.includes("base64,"))));
  await pane.getByLabel("В очередь Codex").click();
  await pane.locator(".queued-note").waitFor();
  assert.equal(sends.length, 1);
  assert.equal(sends[0].queue, true);
  assert.equal(sends[0].session, source);
  assert.equal(sends[0].settings, undefined);
  assert.match(sends[0].images[0], /^data:image\/png;base64,/);
  assert.equal(await box.inputValue(), "");
  messages.push({
    role: "user",
    id: "u2",
    text: sends[0].text,
    clientId: sends[0].clientId,
    images: 1,
  });
  rev++;
  await pane.locator(".queued-note").waitFor({ state: "hidden" });
  assert.equal(await pane.locator(".question").count(), 2);
  await box.fill("Черновик");
  const trigger = pane.getByRole("button", { name: /Настройки модели/ });
  const panel = p.getByRole("dialog", { name: "Настройки модели" });
  const radio = (name: string) => panel.getByRole("radio", { name, exact: true });
  const search = panel.getByRole("textbox", { name: "Поиск моделей" });
  assert.equal(await pane.locator(".bar .model").count(), 1);
  assert.equal(await pane.locator(".choose-speed,.choose-effort").count(), 0);
  await trigger.click();
  assert.ok(await radio("Claude Code").isDisabled());
  await radio("Средний").click();
  assert.ok(await context.isVisible(), "Effort-only changes keep the same context");
  await radio("Низкий").click();
  assert.equal(await pane.locator(".writer-note").count(), 0);
  // A background answer scrolling in Dockview must not close the picker.
  await pane.locator(".feed").evaluate((el) => el.dispatchEvent(new Event("scroll")));
  assert.ok(await panel.isVisible());
  await search.fill("not-a-model");
  await panel.getByText("Моделей не найдено").waitFor();
  await search.fill("gpt-b");
  assert.equal(await radio("gpt-a").count(), 0);
  await search.press("Enter");
  assert.ok(await context.isHidden(), "Never attach model A's usage to model B");
  await radio("Высокий").click();
  assert.equal(await radio("Средний").count(), 0);
  await radio("Быстрая").click();
  assert.equal(await radio("Быстрая").getAttribute("aria-checked"), "true");
  await panel.getByLabel("Сбросить настройки модели").click();
  assert.equal(await radio("gpt-a").getAttribute("aria-checked"), "true");
  assert.ok(await context.isVisible());
  await radio("gpt-b").click();
  await radio("Высокий").click();
  await radio("Быстрая").click();
  await panel.getByRole("button", { name: "Готово" }).click();
  assert.equal(await panel.count(), 0);
  assert.equal(await box.inputValue(), "Черновик");
  assert.match(await trigger.innerText(), /Высокий/);
  assert.equal(await trigger.locator(".picked-name").textContent(), "b");
  assert.equal(await trigger.locator("svg").count(), 2);
  assert.match((await trigger.getAttribute("aria-label"))!, /gpt-b/);
  await trigger.click();
  assert.equal(await radio("Быстрая").getAttribute("aria-checked"), "true");
  await p.keyboard.press("Escape");
  assert.equal(await panel.count(), 0);
  assert.ok(await pane.locator(".send").isDisabled());
  assert.equal(await pane.locator(".history-branch").count(), 0);
  assert.equal(await pane.getByText(/ветку/i).count(), 0);
  assert.equal(sends.length, 1);
  // The original writer releases the thread. Keep this draft and its settings.
  locked = false;
  await p.reload();
  await pane.locator("strong").waitFor();
  assert.equal(await box.inputValue(), "Черновик");
  await pane.locator(".send").click();
  const reply = pane.locator(".answer").filter({ hasText: "Ответ" });
  await reply.locator(".answer-meta").waitFor();
  assert.match(await reply.locator(".answer-time").innerText(), /^\d{2}:\d{2}$/);
  assert.equal(await pane.locator(".answer-meta .picked-name").first().innerText(), "a");
  assert.equal(sends[1].session, source);
  assert.deepEqual(sends[1].settings, {
    model: "gpt-b",
    effort: "high",
    serviceTier: "priority",
  });
  fail = true;
  await pane.locator("textarea").fill("Сохрани меня");
  await pane.locator(".send").click();
  await p.waitForFunction(() =>
    [...document.querySelectorAll("textarea")].some((q) => q.value === "Сохрани меня"),
  );
  assert.equal(await pane.locator(".work-status").count(), 0);
  assert.equal(await pane.locator(".turn-error").count(), 0);
  assert.equal(await pane.locator(".question").filter({ hasText: "Сохрани меня" }).count(), 0);
  await p.locator(".shortcuts button").first().click();
  const fresh = p.locator(".chat:has(.welcome)");
  const headerIcon = fresh.locator(".pane-title > .pane-provider");
  assert.ok(await headerIcon.locator(".logo.codex").isVisible());
  await fresh.locator(".model").click();
  await radio("Claude Code").click();
  assert.ok(await headerIcon.locator(".logo.claude").isVisible());
  assert.equal(await headerIcon.getAttribute("aria-label"), "Claude");
  assert.equal(await panel.getByRole("textbox").count(), 0);
  assert.match(await fresh.locator(".model").innerText(), /Claude Code/);
  await radio("Codex").click();
  assert.ok(await headerIcon.locator(".logo.codex").isVisible());
  assert.equal(await headerIcon.getAttribute("aria-label"), "ChatGPT");
  await search.waitFor();
  const bounds = await panel.boundingBox();
  assert.ok(bounds!.y >= 0 && bounds!.y + bounds!.height <= p.viewportSize()!.height);
  await search.press("ArrowRight");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await search.evaluate((e) => e === document.activeElement), true);
  await fresh.locator("textarea").click();
  assert.equal(await panel.count(), 0);
  assert.equal(sends.length, 3);
  console.log(
    "OK — unified model picker, hidden markers, context and capacity, image paste, preview, reload, queue, original thread, settings and conflict recovery",
  );
};
