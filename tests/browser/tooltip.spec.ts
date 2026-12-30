import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";
import crossGap from "./fixtures/hover.ts";
import capture from "./fixtures/capture.ts";

// Safari steps over buttons unless Option is held. Forma.app turns this on for good.
const tab = process.env.FORMA_WEBKIT ? "Alt+Tab" : "Tab";
export default async (p: Page) => {
  const tip = p.locator("#tip");
  const bar = p.locator("#chat-brand .bar");
  const model = bar.locator(".choose-model");
  const send = bar.locator(".send");
  const other = p.locator("#chat-visits .bar .choose-model");
  const input = p.locator("#qbrand");
  const active = (button: Locator) => button.and(p.locator('[aria-describedby~="tip"]')).waitFor();
  const label = () => tip.locator(".tip-body:not([aria-hidden]) > span").innerText();

  await p.emulateMedia({ reducedMotion: "no-preference" });
  await input.fill("Давай");
  await model.hover();
  await p.mouse.move(0, 0);
  await p.waitForTimeout(400);
  assert.ok(await tip.isHidden(), "Passing over a button should not leave a delayed hint");

  await model.evaluate((el) => el.setAttribute("aria-describedby", "detail"));
  await model.hover();
  await active(model);
  assert.equal(await label(), await model.getAttribute("data-tip"));
  await capture(p, model, tip);
  await p.keyboard.press("Shift");
  assert.ok(await tip.isVisible());
  await tip.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((a) => a.finished));
    // Record transitions even when a slow test runner misses the first frames.
    window.tipEvents = [];
    const animate = node.animate.bind(node);
    node.animate = (frames, options) => {
      window.tipEvents.push((frames as Keyframe[])[0].width ? "move" : "fade");
      return animate(frames, options);
    };
    new MutationObserver(() => window.tipEvents.push("hidden")).observe(node, {
      attributeFilter: ["hidden"],
    });
  });
  await crossGap(p, model, tip);
  assert.equal(await label(), await model.getAttribute("data-tip"));
  await model.hover();
  await active(model);
  await send.hover();
  await active(send);
  assert.equal(await model.getAttribute("aria-describedby"), "detail");
  assert.equal(await label(), await send.getAttribute("data-tip"));
  assert.deepEqual(await p.evaluate(() => window.tipEvents.splice(0)), ["move"]);

  // Across panes the hint should appear locally, never travel across the chat.
  await other.hover();
  await active(other);
  assert.deepEqual(await p.evaluate(() => window.tipEvents.splice(0)), ["fade"]);
  await p.keyboard.press("Escape");
  assert.ok(await tip.isHidden());

  // Keyboard users don't wait for the initial pointer delay.
  await p.emulateMedia({ reducedMotion: "reduce" });
  await input.focus();
  await p.keyboard.press(tab);
  await active(bar.locator(".attach"));
  await p.keyboard.press(tab);
  await active(model);
  assert.equal(await model.getAttribute("aria-describedby"), "detail tip");
  await model.evaluate((el) => {
    el.dataset.tip = "Текст <b>без разметки</b>";
  });
  assert.equal(await label(), "Текст <b>без разметки</b>");
  assert.equal(await tip.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await p.keyboard.press("Escape");
  assert.equal(await model.getAttribute("aria-describedby"), "detail");

  // Moving from a nested trigger back onto its parent restores the parent hint.
  await p.evaluate(() => {
    const outer = document.createElement("div");
    outer.id = "test-outer";
    outer.dataset.tip = "Внешняя";
    outer.style.cssText = "position:fixed;top:8px;left:8px;z-index:80;padding:20px";
    const inner = document.createElement("button");
    inner.dataset.tip = "Внутренняя";
    inner.textContent = "Тест";
    outer.append(inner);
    document.body.append(outer);
  });
  const outer = p.locator("#test-outer");
  const inner = outer.locator("button");
  await inner.hover();
  await active(inner);
  // The parent's padding also fills the gap to the child's tooltip.
  const box = await inner.boundingBox();
  const padding = () => p.mouse.move(box!.x + box!.width / 2, box!.y + box!.height + 3);
  await padding();
  await p.waitForTimeout(260);
  assert.equal(await label(), "Внутренняя");
  await outer.hover({ position: { x: 3, y: 3 } });
  await active(outer);
  assert.equal(await label(), "Внешняя");
  assert.equal(await tip.getAttribute("data-side"), "bottom");
  await padding();
  await crossGap(p, outer, tip, "bottom");
  assert.equal(await label(), "Внешняя");
  await p.mouse.move(0, 0);
  await tip.waitFor({ state: "hidden" });
  await inner.hover();
  await active(inner);
  await outer.evaluate((el) => el.remove());
  await tip.waitFor({ state: "hidden" });

  const usage = p.locator('.subscription-ring[data-agent="Codex"]');
  const limits = p.locator(".subscription-popup");
  await usage.hover();
  await capture(p, usage, limits, "Shift+Meta");
  await crossGap(p, usage, limits);
  await p.mouse.move(0, 0);
  await limits.waitFor({ state: "hidden" });
  const quote = "«Проверяем длинную цитату в подсказке» — это комментарий к сообщению.";
  await model.evaluate((el, text) => {
    el.dataset.tip = text;
  }, quote);
  await model.hover();
  await active(model);
  await crossGap(p, model, tip);
  const caption = tip.locator(".tip-body > span");
  const word = await caption.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 1);
    range.setEnd(el.firstChild!, 10);
    const { x, y, width } = range.getBoundingClientRect();
    return { x, y, width };
  });
  await p.mouse.move(word.x, word.y + 6);
  await p.mouse.down();
  await p.mouse.move(word.x + word.width, word.y + 6, { steps: 6 });
  await p.mouse.up();
  assert.equal(await p.evaluate(() => getSelection()!.toString()), "Проверяем");
  await caption.click();
  const rect = await caption.boundingBox();
  await p.mouse.move(rect!.x + 1, rect!.y + 7);
  await p.mouse.down();
  await p.mouse.move(rect!.x + rect!.width + 20, rect!.y + rect!.height + 10, { steps: 10 });
  await p.waitForTimeout(250);
  await p.mouse.up();
  assert.ok(await tip.isVisible());
  assert.equal(await p.evaluate(() => getSelection()!.toString()), quote);
  await p.evaluate(() =>
    document.addEventListener(
      "copy",
      (e) => {
        e.preventDefault();
        window.copiedTip = getSelection()!.toString();
      },
      { once: true },
    ),
  );
  await p.keyboard.press(process.platform === "darwin" ? "Meta+c" : "Control+c");
  assert.equal(await p.evaluate(() => window.copiedTip), quote);
  await p.keyboard.press("Escape");
  assert.ok(await tip.isHidden());
  console.log("Tooltips OK");
};
