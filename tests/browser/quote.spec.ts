import type { Page } from "playwright-core";
import assert from "node:assert/strict";

export default async (p: Page) => {
  const pane = p.locator("#chat-visits");
  const input = pane.locator(".form textarea");
  const field = pane.locator(".annotation-editor textarea");
  const phrase = pane.locator(".text b");
  const reply = p.getByRole("button", { name: "Ответить", exact: true });
  const tokens = pane.locator(".tokens .quote");
  const meta = pane.locator(".answer-meta");
  const seed = await meta.getAttribute("aria-label");
  assert.match(seed!, /GPT-5\.4.*средний/);
  assert.match(
    (await p.locator("#chat-brand .answer-meta").getAttribute("aria-label"))!,
    /Opus.*высокий/,
  );
  assert.equal(await pane.locator(".tools button").count(), 1);
  assert.ok(await pane.getByRole("button", { name: "Скопировать ответ" }).isVisible());

  const text = await phrase.innerText();
  async function selectPhrase() {
    const box = await phrase.boundingBox();
    const y = box!.y + box!.height / 2;
    await p.mouse.move(box!.x + 1, y);
    await p.mouse.down();
    await p.mouse.move(box!.x + box!.width - 1, y, { steps: 8 });
    assert.equal(await reply.count(), 0);
    await p.mouse.up();
    await reply.waitFor();
    const button = await pane.locator(".selection-reply").boundingBox();
    assert.ok(button!.y + button!.height < box!.y);
    assert.ok(Math.abs(button!.x + button!.width / 2 - box!.x - box!.width / 2) < 2);
  }
  await selectPhrase();
  await p.locator("footer button").last().click();
  assert.equal(await reply.count(), 0);
  assert.equal(await p.evaluate(() => getSelection()!.toString()), "");
  await p.keyboard.press("Escape");
  await selectPhrase();
  await reply.click();
  assert.ok(await field.evaluate((q) => q === document.activeElement));
  await field.fill("Отменить");
  await field.press("Escape");
  assert.equal(await tokens.count(), 0);
  await selectPhrase();
  await reply.click();
  await input.click();
  assert.equal(await tokens.textContent(), text);
  assert.equal(await p.locator("#chat-brand .tokens .quote").count(), 0);
  assert.ok(await input.evaluate((q) => q === document.activeElement));
  await selectPhrase();
  await p.keyboard.press("Tab");
  assert.ok(await reply.evaluate((b) => b === document.activeElement));
  await p.keyboard.press("Escape");
  assert.equal(await reply.count(), 0);
  // Moving on with the keyboard leaves nothing behind.
  await selectPhrase();
  await p.keyboard.press("Tab");
  await p.keyboard.press(process.env.FORMA_WEBKIT ? "Alt+Shift+Tab" : "Shift+Tab");
  assert.equal(await reply.count(), 0);
  await p.evaluate(() => getSelection()!.removeAllRanges());
  await selectPhrase();
  await reply.click();
  await field.press("Tab");
  assert.equal(await tokens.count(), 1);
  await input.press("Backspace");
  assert.equal(await tokens.count(), 0);

  // A selection across the chart should contain prose only.
  const paragraphs = pane.locator(".answer .text");
  await paragraphs.first().evaluate((a) => {
    const feed = a.closest(".feed");
    const end = Array.from(feed!.childNodes).indexOf(a.closest(".answer")!) + 1;
    getSelection()!.setBaseAndExtent(a, 0, feed!, end);
  });
  await reply.waitFor();
  await p.keyboard.press("Escape");
  const expected = (await paragraphs.allInnerTexts()).join("\n\n");
  await paragraphs.evaluateAll(([a, b]) => {
    getSelection()!.setBaseAndExtent(a, 0, b, b.childNodes.length);
  });
  await reply.waitFor();
  await p.keyboard.press("Tab");
  await p.keyboard.press("Enter");
  await field.press("Tab");
  assert.ok(await input.evaluate((q) => q === document.activeElement));
  assert.equal(await tokens.textContent(), expected);
  await pane.getByRole("button", { name: "Убрать из сообщения" }).click();
  await pane.locator(".question").selectText();
  await p.waitForTimeout(80);
  assert.equal(await reply.count(), 0);
  await selectPhrase();
  await reply.click();
  await input.click();
  await input.fill("А сколько было в субботу?");
  await input.press("Enter");
  assert.equal(await pane.locator(".sent-context .quote").textContent(), text);
  assert.equal(await pane.locator(".receipt .answer-meta").count(), 0);
  await pane.locator(".model").click();
  await p.getByRole("menuitemradio", { name: "Claude" }).click();
  await p.reload();
  assert.match(await pane.locator(".model").innerText(), /Claude/);
  assert.equal(await meta.getAttribute("aria-label"), seed);
  assert.equal(await pane.locator(".sent-context .quote").textContent(), text);

  // In a short pane, follow the selected passage only while it's in view.
  await p.setViewportSize({ width: 1020, height: 465 });
  const feed = pane.locator(".feed");
  await paragraphs.first().scrollIntoViewIfNeeded();
  await paragraphs.first().selectText();
  await reply.waitFor();
  const top = await feed.evaluate((el) => el.scrollTop);
  await feed.evaluate((el) => {
    const rect = getSelection()!.getRangeAt(0).getClientRects()[0];
    el.scrollTop += rect.top - el.getBoundingClientRect().top - 50;
  });
  await reply.waitFor();
  await feed.evaluate((el, y) => {
    el.scrollTop = y;
  }, top);
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await reply.waitFor({ state: "hidden" });
  await feed.evaluate((el, y) => (el.scrollTop = y), top);
  await reply.waitFor();
  await p.keyboard.press("Tab");
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await reply.waitFor({ state: "hidden" });
  console.log("OK — selection, keyboard reply, quote persistence and original model");
};
