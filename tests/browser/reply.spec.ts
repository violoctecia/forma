import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Agent, Message } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";

export default async (p: Page) => {
  const claude = await exercise(p, "Claude");
  const second = await p.context().browser()!.newPage({ locale: "ru-RU" });
  try {
    const codex = await exercise(second, "Codex", p.url());
    assert.equal(codex, claude);
  } finally {
    await second.close();
  }
};

async function exercise(p: Page, agent: Agent, url = p.url()) {
  const id = agent.toLowerCase() + "-" + randomUUID();
  const original = "🌿 липа, сосна и липа.";
  const rows: Message[] = [
    { role: "user", id: "q", text: "Назови деревья" },
    { role: "assistant", id: "old", turnId: "t", text: original },
    { role: "user", id: "q1", text: "А ещё?" },
    { role: "assistant", id: "a1", turnId: "t1", text: "Клён" },
  ];
  let captured!: string;
  await p.route("**/__forma/**", async (route) => {
    const d = route.request().postDataJSON();
    const send = (...events: unknown[]) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: events.map((x) => JSON.stringify(x) + "\n").join(""),
      });
    if (d.status) return send({ connected: true, sessions: true });
    if (d.action === "credentials") return send({ claude: true });
    if (d.action === "list")
      return send({
        sessions: [{ id, agent, project: "Тест", title: "Цитаты", updated: 1 }],
        ready: { Claude: true, Codex: true },
      });
    if (d.action === "read")
      return send({
        canSend: true,
        rev: String(rows.length),
        ...(d.rev !== String(rows.length) ? { messages: rows } : {}),
      });
    if (d.action || d.session !== id) return send({});
    captured = d.text;
    rows.push(
      { role: "user", id: "q2" + agent, text: captured },
      { role: "assistant", id: "a2", text: "Принято", turnId: "t2" },
    );
    return send(
      { model: agent === "Claude" ? "claude-test" : "gpt-test", session: id, delta: "Принято" },
      { item: "a2", text: "Принято", done: true },
    );
  });
  p.setDefaultTimeout(6500);
  await p.goto(new URL("/#chat=" + id, url).href);
  const pane = p.locator(".chat").filter({ hasText: "Назови деревья" }).first();
  const offset = original.lastIndexOf("липа");
  await pane
    .locator(".answer .text p")
    .first()
    .evaluate((el, start) => {
      getSelection()!.setBaseAndExtent(el.firstChild!, start, el.firstChild!, start + 4);
    }, offset);
  await pane.getByRole("button", { name: "Ответить", exact: true }).click();
  const field = pane.locator(".annotation-editor textarea");
  await field.fill("Замени");
  await field.press("Enter");
  await pane.locator(".send").click();
  await pane.getByText("Принято", { exact: true }).first().waitFor();
  assert.match(captured, /message_id="old"/);
  assert.doesNotMatch(captured, /сосна|codex|Offset|turnId/i);
  await p.waitForFunction(
    (name) => localStorage.getItem("forma.demo.v1")?.includes("reply:q2" + name + ":0"),
    agent,
  );
  await p.reload();
  await pane.locator(".sent-context .token.quote .token-body").click();
  assert.equal(
    await p.evaluate(() => [...CSS.highlights.get("forma-focus")!][0].startOffset),
    offset,
  );
  return captured;
}
