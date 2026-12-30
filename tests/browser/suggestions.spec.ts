import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Wire } from "../../src/shared/types.ts";
import type { Chat } from "../../src/web/types.ts";
export default async (p: Page) => {
  const node = p.locator("#chat-visits");
  const q = node.locator(".form textarea")!;
  const menu = node.locator(".suggestions");
  const items = menu.getByRole("option");
  const sent: Wire[] = [];
  await p.route("**/__forma/**", (r) => {
    const d = r.request().postDataJSON();
    if (d.action !== "suggest") {
      sent.push(d);
      return r.abort();
    }
    const names = d.kind === "@" ? ["doc/a b.md", "doc/b.md"] : ["diagram-design", "pdf:pdf"];
    return r.fulfill({ json: { items: names.map((name) => ({ name })) } });
  });
  await node.evaluate(async (n: HTMLElement) => {
    const { suggestions } = await import("/src/web/composer/suggestions.ts");
    const q = n.querySelector<HTMLTextAreaElement>(".form textarea")!;
    const chat = (window.suggestChat = { model: "Codex", session: "codex-test" } as Chat);
    const hints = suggestions(chat, n, q);
    q.onkeydown = (e) => hints.keydown(e);
  });
  await q.fill("/");
  await items.first().waitFor();
  await q.press("ArrowDown");
  await q.press("Enter");
  assert.equal(await q.inputValue(), "/review ");
  await q.fill("Описание @a");
  await items.first().waitFor();
  await items.first().click();
  assert.equal(await q.inputValue(), 'Описание @"doc/a b.md" ');
  await q.fill("Применить $pdf");
  await items.first().waitFor();
  await q.press("Tab");
  assert.equal(await q.inputValue(), "Применить $pdf:pdf ");
  await q.fill("a@b.com");
  assert.equal(await menu.count(), 0);
  await q.fill("$");
  await q.press("Escape");
  await p.waitForTimeout(150);
  assert.equal(await menu.count(), 0);
  await p.evaluate(() => (window.suggestChat.model = "Claude"));
  await q.fill("Задача $dia");
  await items.first().waitFor();
  await q.press("Enter");
  assert.equal(await q.inputValue(), "/diagram-design Задача ");
  assert.deepEqual(sent, []);
};
