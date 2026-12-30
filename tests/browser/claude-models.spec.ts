import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Wire } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  const id = "claude-" + randomUUID();
  const models = [
    {
      id: "claude-opus-5-5",
      name: "Opus 5.5",
      default: true,
      effort: "high",
      efforts: ["low", "high", "max"],
      fast: true,
    },
    { id: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: ["low", "high"] },
  ];
  const sends: Wire[] = [];
  await p.route("**/__forma/**", (route) => {
    const d = route.request().postDataJSON(),
      ok = (json: unknown) => route.fulfill({ json });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "credentials")
      return ok({
        claude: true,
        claudePicker: true,
        models: [{ id: "gpt-a", name: "A", efforts: ["low"] }],
      });
    if (d.action === "claude-models") return ok({ models });
    if (d.action === "list")
      return ok({
        sessions: [{ id, agent: "Claude", title: "Проверка", project: "atlas", updated: 1 }],
        ready: { Claude: true, Codex: true },
      });
    if (d.action === "read")
      return ok({
        rev: "1",
        canSend: true,
        model: models[0].id,
        effort: "high",
        messages: d.rev
          ? undefined
          : [
              { role: "user", text: "тест" },
              { role: "assistant", text: "готово" },
            ],
      });
    if (d.action) return ok({});
    if (d.action === "page") return route.fulfill({ json: {} });
    sends.push(d);
    return ok({ done: true, text: "Ок", session: id });
  });
  await p.goto(new URL("/#chat=" + id, p.url()).href);
  const box = p.locator("#chat-" + id);
  const pick = (name: string) =>
    p.locator(".model-picker").getByRole("radio", { name, exact: true });
  await box.locator(".choose-model").click();
  await pick("Sonnet 5.5").click();
  assert.equal(await pick("Быстрая").count(), 0);
  await pick("Низкий").click();
  // The keyboard walks through the list and closes it on the way out.
  const picker = p.locator(".model-picker"),
    tab = process.env.FORMA_WEBKIT ? "Alt+Tab" : "Tab";
  await p.locator(".picker-done").focus();
  await p.keyboard.press("Shift+" + tab);
  assert.ok(await picker.evaluate((el) => el.contains(document.activeElement)));
  await p.locator(".picker-done").focus();
  await p.keyboard.press(tab);
  assert.equal(await picker.count(), 0);
  assert.ok(await box.locator(".choose-model").evaluate((b) => b === document.activeElement));
  await p.waitForTimeout(150);
  await p.reload();
  await box.locator(".choose-model").getByText("Низкий").waitFor();
  assert.match(await box.locator(".choose-model").innerText(), /Sonnet/);
  await box.locator(".form textarea").fill("Проверка");
  await box.locator(".send").click();
  await box.locator(".answer").getByText("Ок").waitFor();
  assert.equal(sends[0].session, id);
  assert.deepEqual(sends[0].settings, { model: models[1].id, effort: "low" });
  await p.locator(".shortcuts button").first().click();
  const fresh = p.locator(".chat:has(.welcome)");
  await fresh.locator(".choose-model").click();
  await pick("Opus 5.5").waitFor();
  assert.equal(await pick("Высокий").getAttribute("aria-checked"), "true");
  await pick("Максимальный").click();
  await pick("Быстрая").click();
  await pick("Codex").click();
  await pick("Claude Code").click();
  assert.equal(await pick("Быстрая").getAttribute("aria-checked"), "true");
  await p.locator(".picker-restore").click();
  assert.equal(await pick("Обычная").getAttribute("aria-checked"), "true");
  await pick("Максимальный").click();
  await pick("Быстрая").click();
  await p.locator(".picker-done").click();
  await fresh.locator(".form textarea").fill("Новый чат");
  await fresh.locator(".send").click();
  await p.waitForTimeout(300);
  assert.deepEqual(sends[1].settings, {
    model: models[0].id,
    effort: "max",
    serviceTier: "priority",
  });
};
