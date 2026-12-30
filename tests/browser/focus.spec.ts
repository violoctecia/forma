import type { Page } from "playwright-core";
import assert from "node:assert/strict";
export default async (p: Page) => {
  const L = (s: string) => p.locator(s);
  const settle = (ms = 240) => p.waitForTimeout(ms);
  const field = L(".title-edit:visible");
  const title = (id: string) => L("#chat-" + id + " .title-action");
  const row = (id: string) => L('nav [data-id="' + id + '"]');
  async function active(id: string) {
    await settle();
    assert.equal(await L(".dv-active-group .chat").count(), 1);
    assert.equal(await L(".dv-active-group .chat").getAttribute("id"), "chat-" + id);
    assert.equal(await L("nav .row[aria-current=true]").getAttribute("data-id"), id);
    const panes = await L(".chat:visible").evaluateAll((chats) =>
      chats.map((c) => ({
        id: c.id,
        opacity: getComputedStyle(c).opacity,
        overlay: getComputedStyle(c, "::after").content,
        background: getComputedStyle(c).backgroundColor,
        parent: getComputedStyle(c.closest(".dv-groupview")!).backgroundColor,
      })),
    );
    assert.equal(panes.length, 2);
    for (const pane of panes) {
      assert.equal(pane.opacity, pane.id === "chat-" + id ? "1" : "0.76");
      assert.equal(pane.overlay, "none");
      assert.equal(pane.background, pane.parent);
    }
  }
  await active("brand");
  const fonts = await L(".row-title, .pane-title, .user, .text, .form textarea").evaluateAll(
    (els) => [...new Set(els.map((el) => getComputedStyle(el).fontFamily))],
  );
  assert.equal(fonts.length, 1);
  // Chrome on macOS serializes BlinkMacSystemFont as "system-ui".
  assert.match(fonts[0], /-apple-system.*(BlinkMacSystemFont|system-ui).*Inter Variable/i);
  const source = await title("visits").innerText();
  await title("visits").click();
  await active("visits");
  assert.equal(
    await field.evaluate((f: HTMLInputElement) =>
      f.value.slice(f.selectionStart!, f.selectionEnd!),
    ),
    source,
  );
  await field.fill("Временное");
  await field.press("Escape");
  assert.equal(await title("visits").innerText(), source);
  await title("visits").press("Enter");
  await field.fill("   ");
  await field.press("Enter");
  assert.equal(await title("visits").innerText(), source);
  await L("#qvisits").fill("Сохранить черновик");
  await title("visits").click();
  await field.fill("  Новая статистика  ");
  await field.press("Enter");
  assert.equal(await title("visits").innerText(), "Новая статистика");
  assert.equal(await row("visits").locator(".row-title").innerText(), "Новая статистика");
  assert.equal(await L("#qvisits").inputValue(), "Сохранить черновик");
  await p.reload();
  await settle();
  assert.equal(await title("visits").innerText(), "Новая статистика");
  await title("visits").click();
  await field.fill("Посещения за неделю");
  await row("db").click();
  await active("db");
  assert.equal(await row("visits").locator(".row-title").innerText(), "Посещения за неделю");
  await row("visits").click();
  await active("visits");
  await L("#hide").click();
  await settle(360);
  await L("#qbrand").click();
  await active("brand");
  await L("footer button").last().click();
  await p.keyboard.press("Escape");
  // The floating pane header covers the top of the feed.
  await L("#chat-visits .feed").click({ position: { x: 10, y: 80 } });
  await active("visits");
  await L("#hide").click();
  await settle(370);
  await L(".shortcuts button").first().click();
  await L(".chat:has(.welcome) .title-action").click();
  await field.fill("Ручное название");
  await field.press("Enter");
  await L(".chat:has(.welcome) textarea").fill("Первое сообщение");
  await p.keyboard.press("Enter");
  await settle();
  assert.equal(await L(".dv-active-group .title-action").innerText(), "Ручное название");
  await p.setViewportSize({ width: 1000, height: 480 });
  await settle();
  const nav = L("nav");
  assert.equal(await nav.evaluate((n) => getComputedStyle(n).scrollbarWidth), "none");
  assert.ok(await nav.evaluate((n) => n.scrollHeight > n.clientHeight));
  await nav.evaluate((n) => (n.scrollTop = 0));
  await p.mouse.move(175, 250);
  await p.mouse.wheel(0, 220);
  await settle();
  assert.ok((await nav.evaluate((n) => n.scrollTop)) > 0);
  const x = await L("aside").evaluate((e) => e.getBoundingClientRect().right);
  for (const dx of [-7, 0, 5])
    assert.equal(
      await p.evaluate((x) => document.elementFromPoint(x, 230)!.id, x + dx),
      "side-handle",
    );
  await p.mouse.move(x + 5, 230);
  await p.mouse.down();
  await p.mouse.move(x + 70, 230, { steps: 10 });
  await p.mouse.up();
  await settle(340);
  assert.equal((await L("aside").boundingBox())!.width, x + 65);
  console.log("OK — one scrollable sidebar edge, inline rename, focus, themes and persistence");
};
