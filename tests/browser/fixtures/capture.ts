import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";

// The OS can intercept the last key and temporarily own the pointer. Simulate
// Chrome's side only, without opening the system capture UI or using the clipboard.
export default async function capture(
  p: Page,
  anchor: Locator,
  popup: Locator,
  shortcut: string | null = "Meta+Shift+4",
) {
  await popup.waitFor();
  if (shortcut) await p.keyboard.press(shortcut);
  await anchor.evaluate((element) => {
    element.dispatchEvent(new PointerEvent("pointerout", { pointerType: "mouse", bubbles: true }));
    element.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    element.dispatchEvent(new FocusEvent("blur"));
    element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    window.dispatchEvent(new FocusEvent("blur"));
  });
  await p.waitForTimeout(420);
  assert.ok(await popup.isVisible(), "Lost the popup while taking a screenshot");
  await p.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
}
