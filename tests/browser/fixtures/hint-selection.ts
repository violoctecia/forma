import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";
export default async (p: Page, popup: Locator, label: Locator) => {
  const word = await label.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y: y + height / 2, width, text: el.textContent };
  });
  await p.mouse.move(word.x + 0.5, word.y);
  await p.mouse.down();
  await p.mouse.move(word.x + word.width - 0.5, word.y, { steps: 8 });
  await p.mouse.up();
  assert.equal(await p.evaluate(() => getSelection()!.toString().trim()), word.text);
  await p.mouse.move(5, 5);
  await p.waitForTimeout(320);
  assert.ok(await popup.isVisible());
  await p.evaluate(() => {
    window.hintCopy = null;
    document.addEventListener(
      "copy",
      (e) => {
        e.preventDefault();
        window.hintCopy = getSelection()!.toString().trim();
      },
      { once: true },
    );
  });
  await p.keyboard.press(process.platform === "darwin" ? "Meta+c" : "Control+c");
  assert.equal(await p.evaluate(() => window.hintCopy), word.text);
  await p.evaluate(() => getSelection()!.removeAllRanges());
};
