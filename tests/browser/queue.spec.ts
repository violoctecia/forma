import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export default async (p: Page, screenshot?: string) => {
  const id = "codex-" + randomUUID();
  const make = (text: string) => ({
    id: randomUUID(),
    key: randomUUID(),
    preview: text,
    text,
    editable: true,
  });
  let items = [make("Добавь разбивку по дням"), make("Проверь итоговую конверсию")];
  let rev = 1,
    local = true;
  await p.route("**/__forma/**", (r) => {
    const d = r.request().postDataJSON();
    const ok = (x: unknown) =>
      r.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify(x) + "\n" });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "list")
      return ok({
        sessions: [{ agent: "Codex", project: "Тест", title: "Очередь", updated: 1, id }],
        ready: { Codex: true },
      });
    if (d.action === "credentials")
      return ok({
        queue: true,
        models: [
          {
            id: "gpt-6.3-astra",
            name: "GPT-6.3-Astra",
            efforts: ["medium"],
            effort: "medium",
            default: true,
          },
        ],
      });
    if (d.action === "read")
      return ok({
        writer: true,
        busy: true,
        canSend: true,
        rev: "a",
        messages: d.rev ? undefined : [{ role: "user", text: "Тест" }],
      });
    if (d.action !== "queue") return r.abort();
    if (d.op) {
      assert.equal(d.version, rev);
      const i = items.findIndex((x) => x.key === d.key);
      assert.ok(i >= 0);
      if (d.op === "edit") items[i].text = items[i].preview = d.text;
      if (d.op === "up" || d.op === "down") items.reverse();
      if (d.op === "delete" || d.op === "steer") items.splice(i, 1);
      rev++;
    }
    return ok({ items, version: rev, canSteer: local, turn: local ? "test" : undefined });
  });
  p.setDefaultTimeout(7500);
  await p.goto(new URL("/#chat=" + id, p.url()).href);
  const chat = p.locator("#chat-" + id),
    rows = chat.locator(".queued-note");
  await rows.nth(1).waitFor();
  const draft = chat.locator(".form textarea");
  await draft.fill("Мой черновик");
  const first = rows.first();
  await first.getByLabel("Действия с сообщением").click();
  await p.getByText("Переместить ниже").click();
  await first.getByText("Проверь итоговую конверсию").waitFor();
  await first.locator(".queue-preview").click();
  const text = "Проверь конверсию " + "по дням ".repeat(12) + "ещё раз";
  await p.getByLabel("Текст в очереди").fill(text);
  await p.getByRole("button", { name: "Сохранить", exact: true }).click();
  await first.getByText(text).waitFor();
  await first.getByLabel("Удалить из очереди").click();
  await rows.nth(1).waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "Мой черновик");
  if (screenshot) {
    await p.evaluate(() => document.body.classList.remove("light"));
    await draft.fill("");
    await p.mouse.move(1, 1);
    await p.waitForTimeout(450);
    const r = await chat.locator(".wrap").boundingBox();
    await p.screenshot({
      path: screenshot,
      clip: { x: r!.x - 8, y: r!.y - 10, width: r!.width + 16, height: r!.height + 10 },
    });
  }
  await first.getByLabel("Скорректировать", { exact: true }).click();
  await first.waitFor({ state: "hidden" });
  local = false;
  items = [make("Сообщение из приложения")];
  rev++;
  await first.getByText("В Codex").waitFor();
  assert.equal(await first.locator("a").getAttribute("href"), "codex://threads/" + id.slice(6));
  await p.reload();
  await first.getByText("Сообщение из приложения").waitFor();
  console.log("OK — queue sync, move, full text, draft, delete, steer and external handoff");
};
