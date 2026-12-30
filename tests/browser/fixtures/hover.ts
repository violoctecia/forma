import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";

// Pause longer than any close timer, including while over the empty gap.
export default async function crossGap(p: Page, trigger: Locator, popup: Locator, side = "top") {
  await popup.waitFor();
  await popup.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished)));
  const a = await trigger.boundingBox(),
    b = await popup.boundingBox();
  const x = (a!.x + a!.width / 2 + b!.x + b!.width / 2) / 2;
  const y = (a!.y + a!.height / 2 + b!.y + b!.height / 2) / 2;
  const [mx, my] =
    side === "right"
      ? [(a!.x + a!.width + b!.x) / 2, y]
      : [x, side === "top" ? (a!.y + b!.y + b!.height) / 2 : (a!.y + a!.height + b!.y) / 2];
  await p.mouse.move(mx, my, { steps: 6 });
  await p.waitForTimeout(360);
  assert.ok(await popup.isVisible(), "Closed in the gap on the way to the popup");
  await p.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 6 });
  await p.waitForTimeout(360);
  assert.ok(await popup.isVisible(), "Closed under the pointer");
  assert.ok(await popup.evaluate((node) => node.matches(":hover")));
}
