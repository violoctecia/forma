import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  const sessions = ["Codex", "Claude"].map((agent) => ({
    agent,
    projectKey: "shared",
    project: "Тест",
    title: agent,
    updated: 1,
    id: agent.toLowerCase() + "-" + randomUUID(),
  }));
  await p.route("**/__forma/**", (route) => route.abort());
  await p.addInitScript((sessions) => {
    const original = window.fetch;
    const streams = new Map<string, ReadableStreamDefaultController>(),
      log: unknown[] = (window.decisions = []);
    const encode = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj) + "\n");
    window.fetch = async (url, opts) => {
      if (!String(url).startsWith("/__forma/")) return original(url, opts);
      const d = JSON.parse(opts!.body as string);
      const ok = (x: unknown) => new Response(encode(x));
      if (d.status) return ok({ connected: true, sessions: true });
      if (d.action === "list") return ok({ sessions, ready: { Codex: true, Claude: true } });
      if (d.action === "credentials") return ok({ models: [], claude: true });
      if (d.action === "read")
        return ok({
          canSend: true,
          rev: "1",
          messages: [
            { role: "user", text: "Начало" },
            { role: "assistant", text: "Готово" },
          ],
        });
      if (d.action === "approval") {
        const stream = streams.get(d.id)!;
        log.push(d.allow);
        stream.enqueue(encode({ approvalClosed: d.id }));
        stream.enqueue(encode({ done: true, text: "Принято" }));
        stream.close();
        return ok({ ok: true });
      }
      if (d.action) return ok({});
      log.push([url, d.mode]);
      return new Response(
        new ReadableStream({
          start(stream) {
            streams.set(d.clientId, stream);
            stream.enqueue(encode({ tasks: [{ kind: "terminal", label: "Тесты" }] }));
            stream.enqueue(
              encode({ approval: { id: d.clientId, title: "Действие", detail: "<b>тест</b>" } }),
            );
          },
        }),
      );
    };
  }, sessions);
  for (const entry of sessions) {
    await p.goto(new URL("/#chat=" + entry.id, p.url()).href);
    await p.reload();
    const pane = p.locator("#chat-" + entry.id);
    await pane.locator(".answer").first().waitFor();
    await pane.locator(".choose-model").click();
    const select = p.getByLabel("Режим доступа", { exact: true });
    const project = p.getByLabel("Доступ проекта", { exact: true });
    assert.equal(await select.inputValue(), "");
    assert.equal(await project.inputValue(), entry.agent === "Codex" ? "full" : "edit");
    if (entry.agent === "Codex") {
      await project.selectOption("edit");
      await select.selectOption("auto");
      await p.reload();
      await pane.locator(".answer").first().waitFor();
      await pane.locator(".choose-model").click();
      assert.equal(await select.inputValue(), "auto");
      assert.equal(await project.inputValue(), "edit");
      await select.selectOption("");
      assert.match(
        (await pane.locator(".choose-model").getAttribute("aria-label"))!,
        /Правки проекта/,
      );
    }
    await select.selectOption("ask");
    await p.locator(".picker-done").click();
    const input = pane.locator("textarea");
    await input.fill("Проверка");
    await input.press("Enter");
    const panel = pane.locator(".permission-panel");
    await panel.waitFor();
    const tasks = pane.locator(".task-strip");
    await tasks.waitFor();
    assert.equal(await tasks.locator(".task-mode").textContent(), "С подтверждением");
    assert.equal(await panel.locator("pre").innerText(), "<b>тест</b>");
    const allow = entry.agent === "Claude";
    await panel.getByText(allow ? "Разрешить" : "Отклонить").click();
    await panel.waitFor({ state: "hidden" });
    await tasks.waitFor({ state: "hidden" });
    assert.deepEqual(await p.evaluate(() => window.decisions), [
      ["/__forma/" + entry.agent.toLowerCase(), "ask"],
      allow,
    ]);
    await p.reload();
    await pane.locator(".answer").first().waitFor();
    await pane.locator(".choose-model").click();
    assert.equal(await select.inputValue(), "ask");
    await select.selectOption("full");
    await p.locator(".picker-done").click();
    await input.fill("Полный доступ");
    await input.press("Enter");
    await panel.waitFor();
    assert.deepEqual(await p.evaluate(() => window.decisions[0]), [
      "/__forma/" + entry.agent.toLowerCase(),
      "full",
    ]);
    await tasks.waitFor();
    assert.equal(await tasks.locator(".task-mode").textContent(), "Полный доступ");
    await panel.getByText("Отклонить").click();
    await panel.waitFor({ state: "hidden" });
    await pane.locator(".choose-model").click();
    assert.equal(await select.inputValue(), "full");
    await p.locator(".picker-done").click();
  }
};
