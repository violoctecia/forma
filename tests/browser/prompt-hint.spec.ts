import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Wire } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  const sessions = ["Claude", "Codex"].map((agent) => ({
    id: agent.toLowerCase() + "-" + randomUUID(),
    agent,
    project: "Forma",
    title: agent,
    updated: 1,
  }));
  const sent: Wire[] = [];
  const latest = new Map();
  await p.addInitScript(() => {
    const fetchOrig = window.fetch;
    window.fetch = async (url, init) => {
      if (!init?.body || typeof init.body !== "string" || !init.body.includes("Проверка задержки"))
        return fetchOrig(url, init);
      const { session } = JSON.parse(init.body);
      return new Response(
        new ReadableStream({
          start(controller) {
            const write = (data: unknown) =>
              controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + "\n"));
            write({ session, done: true, item: "delayed", text: "Уже готово", predicting: true });
            window.finishPrediction = () => {
              write({ suggestion: "Старая подсказка" });
              controller.close();
            };
          },
        }),
      );
    };
  });
  const suggestion = "Проверь ещё раз на стенде";
  await p.route("**/__forma/**", async (r) => {
    const d = r.request().postDataJSON();
    const ok = (json: unknown) => r.fulfill({ json });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "list") return ok({ sessions, ready: { Codex: true, Claude: true } });
    if (d.action === "credentials") return ok({ models: [], claude: true });
    if (d.action === "read")
      return ok({
        canSend: true,
        rev: "1",
        ...(!d.rev && {
          messages: [
            { role: "user", text: "Привет" },
            latest.get(d.id) || { role: "assistant", text: "Что проверим?" },
          ],
        }),
      });
    if (d.action) return ok({});
    sent.push(d);
    const id = randomUUID();
    const turnId = d.session.startsWith("codex-") ? randomUUID() : undefined;
    latest.set(d.session, { role: "assistant", id, turnId, text: "Проверил." });
    const result = {
      turnId,
      session: d.session,
      done: true,
      predicting: !!d.suggest,
      item: id,
      text: "Проверил",
    };
    return r.fulfill({
      body:
        JSON.stringify(result) + "\n" + (d.suggest ? JSON.stringify({ suggestion }) + "\n" : ""),
    });
  });
  for (const { id, agent } of sessions) {
    await p.goto(new URL("/#chat=" + id, p.url()).href);
    await p.reload();
    const chat = p.locator("#chat-" + id);
    const box = chat.locator(".form > textarea");
    const hint = chat.locator(".prompt-hint > div");
    await box.waitFor();
    if (agent === "Codex") {
      await p.locator(".appearance-button").click();
      const toggle = p.locator(".prompt-settings").getByRole("checkbox", { name: "Codex" });
      assert.equal(await toggle.isChecked(), false);
      await toggle.check();
      await p.keyboard.press("Escape");
    }
    const ask = async (key: string, reload = false) => {
      const count = sent.length;
      await box.fill("Проверь");
      await box.press("Enter");
      await hint.waitFor();
      assert.equal(sent.length, count + 1);
      assert.equal(sent.at(-1).suggest, true);
      assert.equal(await box.inputValue(), "");
      assert.equal(await box.getAttribute("placeholder"), "");
      if (reload) {
        await p.reload();
        await hint.waitFor({ timeout: 5000 });
        assert.equal(await hint.locator("span").textContent(), suggestion);
      }
      if (key === "click") await hint.getByRole("button").click();
      else await box.press(key);
      await hint.waitFor({ state: "hidden" });
      assert.equal(await box.inputValue(), key === "Escape" ? "" : suggestion);
      assert.equal(await box.getAttribute("placeholder"), "Ответить…");
      assert.equal(sent.length, count + 1);
    };
    await ask("Tab", true);
    await ask("ArrowRight");
    await ask("click");
    await ask("Escape", true);
    await p.reload();
    await chat.getByText("Проверил.", { exact: true }).waitFor();
    assert.equal(await hint.isVisible(), false);
    await box.fill("Проверь");
    await box.press("Enter");
    await hint.waitFor();
    latest.set(id, { role: "assistant", id: randomUUID(), text: "Новый ответ" });
    await p.reload();
    await chat.getByText("Новый ответ", { exact: true }).waitFor();
    assert.equal(await hint.isVisible(), false);
    await box.fill("Проверь");
    await box.press("Enter");
    await hint.waitFor();
    await box.fill("Свой текст");
    assert.equal(await hint.isVisible(), false);
    assert.equal(await box.inputValue(), "Свой текст");
    await box.fill("Проверка задержки");
    await box.press("Enter");
    await chat.getByText("Уже готово", { exact: true }).waitFor();
    await chat.locator('.send[data-mode="send"]').waitFor();
    await ask("Escape");
    await p.evaluate(() => window.finishPrediction());
    await p.waitForTimeout(100);
    assert.equal(await hint.isVisible(), false);
  }
  console.log("OK — both providers, opt-in, Tab, right arrow, click, dismiss and draft protection");
};
