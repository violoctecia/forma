import type { Page } from "playwright-core";
import assert from "node:assert/strict";

// Forma.app moves its window by an empty place at the top of the page. Everything
// else there keeps working: a title moves its chat, a button is a button.
export default async (p: Page) => {
  await p.addInitScript(() => {
    window.barCalls = [];
    Object.defineProperty(window, "webkit", {
      value: {
        messageHandlers: { bar: { postMessage: (what: string) => window.barCalls.push(what) } },
      },
    });
  });
  await p.reload();
  await p.evaluate(() => {
    document.documentElement.style.setProperty("--strip", "52px");
    document.documentElement.style.setProperty("--buttons", "13px");
    document.documentElement.classList.add("titled");
  });
  const headings = p.locator(".pane-heading");
  await headings.nth(1).waitFor();
  const calls = () => p.evaluate(() => window.barCalls.splice(0));
  const press = async (x: number, y: number) => {
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.up();
    return calls();
  };

  // The headers start at the very top and share a line with the window buttons.
  const first = (await headings.nth(0).boundingBox())!;
  const second = (await headings.nth(1).boundingBox())!;
  assert.deepEqual([first.y, second.y, first.height], [0, 0, 52]);
  const toggle = (await p.locator("#hide").boundingBox())!;
  assert.equal(toggle.y + toggle.height / 2, 26);

  const empty = first.x + first.width * 0.7;
  assert.deepEqual(await press(empty, 26), ["press"]);
  assert.deepEqual(await press(second.x + second.width * 0.7, 26), ["press"]);
  assert.deepEqual(await press(150, 26), ["press"]);
  assert.deepEqual(await press(empty, 200), [], "The text of a chat moved the window");

  const title = (await p.locator(".pane-title .title-text").first().boundingBox())!;
  assert.deepEqual(await press(title.x + 20, 26), [], "A title moved the window");
  await p.locator(".title-edit:visible").waitFor();
  await p.keyboard.press("Escape");

  // A double click opens one of several chats wide. A lone chat zooms the window.
  await p.mouse.dblclick(150, 26);
  assert.deepEqual(await calls(), ["press", "press", "zoom"]);
  await p.mouse.dblclick(empty, 26);
  await p.locator("#dock.zoomed").waitFor();
  assert.ok(!(await calls()).includes("zoom"));
  await p.mouse.dblclick(empty, 26);
  await p.locator("#dock:not(.zoomed)").waitFor();
  await calls();

  // An open dialog shades the page, and the window still moves.
  await p.locator(".settings-button").click();
  assert.deepEqual(await press(empty, 26), ["press"]);
  await p.locator("dialog[open]").waitFor({ state: "hidden" });

  // With the sidebar collapsed the chat in the corner leaves room for the buttons.
  await p.locator("#hide").click();
  assert.deepEqual(await calls(), [], "A button moved the window");
  await p.locator("body.compact .corner").waitFor();
  assert.equal(await p.locator(".corner").count(), 1);
  const padding = (n: number) =>
    headings.nth(n).evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  assert.equal((await padding(0)) - (await padding(1)), 13);

  // Full screen has no strip and nothing to move.
  await p.evaluate(() => document.documentElement.style.setProperty("--strip", "0px"));
  assert.deepEqual(await press(empty, 26), []);
};
