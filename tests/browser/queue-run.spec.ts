import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Message, QueueItem, Wire } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";
export default async (p: Page) => {
  await exercise(p, false);
  await p.goto(new URL("/?demo=1", p.url()).href);
  await p.unroute("**/__forma/**");
  await exercise(p, true);
};

async function exercise(p: Page, automatic: boolean) {
  const id = "codex-" + randomUUID(),
    key = randomUUID();
  let items: QueueItem[] = [],
    version = 0,
    finish!: () => void;
  const completed = new Promise<void>((r) => (finish = r));
  const messages: Message[] = [
    { role: "user", id: "1", text: "Раньше" },
    { role: "assistant", id: "2", text: "Да" },
  ];
  const requests: Wire[] = [];
  await p.route("**/__forma/**", async (r) => {
    const d = r.request().postDataJSON();
    const ok = (x: unknown) =>
      r.fulfill({
        contentType: "application/x-ndjson",
        body: JSON.stringify(x) + "\n",
      });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "list")
      return ok({
        sessions: [{ agent: "Codex", project: "Тест", title: "Очередь", updated: 1, id }],
        ready: { Codex: true },
      });
    if (d.action === "credentials") return ok({ queue: true });
    if (d.action === "read")
      return ok({
        writer: false,
        busy: false,
        canSend: true,
        rev: String(messages.length),
        messages: d.rev === String(messages.length) ? undefined : messages,
      });
    if (d.action === "queue")
      return ok({ items, version, canSteer: items.length > 0, turn: "active" });
    if (d.action === "prepare") return ok({});
    if (d.action === "usage") return ok({ limits: [] });
    if (d.action === "page") return r.fulfill({ json: {} });
    requests.push(d);
    if (d.queue) {
      items = [{ id: d.clientId, key, preview: d.text, text: d.text, editable: true }];
      version++;
      return ok({ queued: d.clientId, done: true });
    }
    if (!d.queuedStart) await completed;
    else {
      items = [];
      version++;
    }
    if (automatic) {
      const clientId = items[0].id;
      items = [];
      version++;
      messages.push(
        { role: "user", id: "u1", text: d.text },
        { role: "assistant", id: "a1", text: "Первый ответ" },
        { role: "user", id: "u2", clientId, text: "Ещё" },
        { role: "assistant", id: "a2", text: "Второй ответ" },
      );
      return r.fulfill({
        contentType: "application/x-ndjson",
        body: [
          { model: "gpt-test", turnId: "one", accepted: true },
          { turnDone: true, text: "Первый ответ", turnId: "one" },
          { nextTurn: true, turnId: "two", accepted: true },
          { queuedInput: { clientId, text: "Ещё", images: 0 } },
          { item: "a2", delta: "Второй " },
          { item: "a2", done: true, text: "Второй ответ", turnId: "two" },
        ]
          .map((event) => JSON.stringify(event))
          .join("\n"),
      });
    }
    const text = d.queuedStart ? "Второй ответ" : "Первый ответ";
    messages.push(
      { role: "user", text: d.text || "Ещё", id: randomUUID() },
      { role: "assistant", text, id: randomUUID() },
    );
    return ok({ text, done: true, model: "gpt-test" });
  });
  p.setDefaultTimeout(7500);
  await p.goto(new URL("/#chat=" + id, p.url()).href);
  const chat = p.locator("#chat-" + id);
  const box = chat.locator(".form textarea");
  await chat.getByText("Да", { exact: true }).waitFor();
  await box.fill("Начни");
  await box.press("Enter");
  await chat.locator(".send.stopping").waitFor();
  await box.fill("Ещё");
  await chat.getByLabel("В очередь Codex").click();
  await chat.locator(".queued-note").waitFor();
  await box.fill("Останусь в черновике");
  finish();
  await chat.getByText("Второй ответ", { exact: true }).waitFor();
  await chat.locator(".send.stopping").waitFor({ state: "detached" });
  await chat.locator(".queued-note").waitFor({ state: "detached" });
  assert.equal(requests.length, automatic ? 2 : 3);
  if (!automatic) {
    assert.equal(requests[2].queuedStart, key);
    assert.equal(requests[2].text, "");
  }
  assert.equal(await chat.getByText("Ещё", { exact: true }).count(), 1);
  assert.equal(await chat.getByText("Первый ответ", { exact: true }).count(), 1);
  assert.equal(await chat.getByText("Второй ответ", { exact: true }).count(), 1);
  assert.equal(await box.inputValue(), "Останусь в черновике");
  console.log(
    "OK — queue during a live turn, preserved draft,",
    automatic ? "native continuation" : "resume by native ID",
  );
}
