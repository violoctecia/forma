import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";
import crossGap from "./fixtures/hover.ts";

// Controls shown on hover must stay while their own caption is open, and a
// caption must not take the pointer from the row it happens to cover.
export default async (p: Page) => {
  const tip = p.locator("#tip");
  const opacity = (box: Locator) => box.evaluate((el) => +getComputedStyle(el).opacity);
  const rest = () => p.waitForTimeout(420);
  const row = (id: string) => p.locator('nav [data-id="' + id + '"]').locator("..");
  const actions = (id: string) => row(id).locator(".thread-actions");
  const list = p.locator('.project-chats[data-project="Оригами"] .row');
  const [upper, lower] = await list.evaluateAll((all) =>
    all.slice(2, 4).map((el) => el.dataset.id!),
  );

  // New chats go to the project below, so these rows don't move.
  await p.locator('nav [data-id="api"]').click();
  // The pin mark gives way to the button in the same frame, without a gap.
  const pinned = p.locator("nav .thread:has(.row.pinned)").first();
  const swaps = pinned.evaluate(
    (el) =>
      new Promise((done) => {
        const seen = [];
        (function look() {
          const mark = el.querySelector(".signals")!.getClientRects().length > 0;
          seen.push(mark || +getComputedStyle(el.querySelector(".thread-actions")!).opacity === 1);
          if (el.matches(":hover") && seen.length > 20) done(seen.every(Boolean));
          else requestAnimationFrame(look);
        })();
      }),
  );
  await pinned.hover();
  assert.ok(await swaps, "The pin blinked under the pointer");

  // Move up the column of buttons slowly enough for the caption to open.
  await row(lower).hover();
  await actions(lower).getByLabel("В архив").hover();
  await tip.waitFor();
  const target = await actions(upper).getByLabel("В архив").boundingBox();
  const x = target!.x + target!.width / 2,
    y = target!.y + target!.height / 2;
  await p.mouse.move(x, y, { steps: 12 });
  await rest();
  assert.ok(
    await row(upper).evaluate((el) => el.matches(":hover")),
    "The caption took the pointer",
  );
  assert.equal(await opacity(actions(upper)), 1);
  assert.ok(await tip.isVisible());

  // Another chat or a new title updates the list without a new fade.
  await p.evaluate(
    ({ id, x, y }) => {
      const line = document.querySelector('nav [data-id="' + id + '"]')!.parentElement!;
      window.navRow = line;
      window.navOpacity = [];
      (function look() {
        const at = document.elementFromPoint(x, y)?.closest(".thread");
        window.navOpacity.push(
          at === line ? +getComputedStyle(line.lastElementChild!).opacity : -1,
        );
        window.navLook = requestAnimationFrame(look);
      })();
    },
    { id: upper, x, y },
  );
  const before = await p.locator("nav .row").count();
  await p.keyboard.press("Alt+KeyN");
  await rest();
  const seen = await p.evaluate(() => {
    cancelAnimationFrame(window.navLook);
    return { same: window.navRow.isConnected, opacity: window.navOpacity };
  });
  assert.ok(seen.same, "The row under the pointer was replaced");
  assert.equal(await p.locator("nav .row").count(), before + 1);
  assert.equal(Math.min(...seen.opacity), 1, "The controls faded in again");

  // The answer caption can still be reached and read. Its line stays.
  const line = p.locator("#chat-visits .answer > .tools").last();
  await line.scrollIntoViewIfNeeded();
  const model = line.locator(".model-label");
  await line.locator("..").hover();
  await model.hover();
  await crossGap(p, model, tip);
  assert.equal(await opacity(line), 1, "The line hid under its own caption");
  await p.mouse.move(2, 2);
  await rest();
  assert.equal(await opacity(line), 0);
  assert.ok(await tip.isHidden());
};
