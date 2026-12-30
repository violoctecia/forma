import type { Page } from "playwright-core";
import assert from "node:assert/strict";

// Search in a chat: the Mac app has no search of its own, unlike a browser.
export default async (p: Page) => {
  const bar = p.locator(".find-bar"),
    input = bar.locator("input"),
    count = bar.locator(".find-count");
  const add = (id: string, text: string) =>
    p.evaluate(
      async ([id, text]) => {
        const { markdown } = await import("/src/web/markdown/markdown.ts");
        let root = document.getElementById(id!);
        if (!root) {
          root = document.createElement("div");
          root.id = id!;
          document.querySelector(".dv-active-group .feed")!.append(root);
        }
        markdown(root, text!, {});
      },
      [id, text],
    );
  // The words under both marks, and whether the current one can be seen.
  const marks = () =>
    p.evaluate(() => {
      const list = (name: string) => [...(CSS.highlights.get(name) || [])].map(String);
      const [current] = CSS.highlights.get("forma-find-current") || [];
      const box = (current as Range | undefined)?.getBoundingClientRect();
      const under = document.querySelector(".find-bar")?.getBoundingClientRect();
      return {
        all: list("forma-find"),
        current: list("forma-find-current"),
        seen: !!box && !!under && box.top >= under.bottom && box.bottom < innerHeight - 90,
      };
    });
  await add(
    "words",
    [
      "Зелёный **жи**раф один.",
      "Конец жи\n\nраф другого абзаца.",
      "line\n\n".repeat(60),
      "```ts\nconst x = 'жираф';\n```",
      "| a | b |\n|---|---|\n| ЖИРАФ | y |",
    ].join("\n\n"),
  );

  await p.locator(".dv-active-group .form textarea").focus();
  await p.keyboard.press("Meta+f");
  await input.waitFor();
  assert.ok(await input.evaluate((n) => n === document.activeElement));
  // The letters may be bold, in code or in a table, but not in two paragraphs.
  await input.fill("жираф");
  assert.deepEqual((await marks()).all, ["жираф", "жираф", "ЖИРАФ"]);
  const start = Number((await count.innerText()).match(/^(\d) из 3$/)![1]);
  // Forward through all of them and back to the same one. Each comes into view.
  for (let i = 1; i <= 3; i++) {
    await p.keyboard.press(i % 2 ? "Enter" : "Meta+g");
    await p.waitForTimeout(80);
    assert.equal(await count.innerText(), ((start - 1 + i) % 3) + 1 + " из 3");
    assert.ok((await marks()).seen, "Match " + i + " is in view");
  }
  await p.keyboard.press("Shift+Enter");
  await p.keyboard.press("Meta+Shift+g");
  assert.equal(await count.innerText(), ((start + 0) % 3) + 1 + " из 3");

  await input.fill("зеленый жираф");
  assert.deepEqual((await marks()).current, ["Зелёный жираф"]);
  await input.fill("нет такого слова");
  assert.equal(await count.innerText(), "Не найдено");
  assert.ok(await bar.locator("button").first().isDisabled());
  await p.keyboard.press("Enter");

  // The model and the effort under an answer are not a part of the conversation.
  const details = p.locator(".dv-active-group .answer-meta").first();
  assert.match((await details.textContent())!, /Высокий/);
  await input.fill("Высокий");
  assert.equal(await count.innerText(), "Не найдено");

  // The answer goes on while the search is open.
  await input.fill("страус");
  assert.equal(await count.innerText(), "Не найдено");
  await add("next", "Страус и **страус**.");
  await p.waitForTimeout(400);
  assert.equal(await count.innerText(), "1 из 2");
  await p.keyboard.press("Enter");
  await add("next", "Ещё страус. Страус и **страус**.");
  await p.waitForTimeout(400);
  assert.match(await count.innerText(), /из 3$/);

  // Esc closes it, removes the marks and returns to the message.
  await p.keyboard.press("Escape");
  assert.equal(await bar.count(), 0);
  assert.deepEqual(await marks(), { all: [], current: [], seen: false });
  assert.ok(
    await p
      .locator(".dv-active-group .form textarea")
      .evaluate((n) => n === document.activeElement),
  );

  // Selected words are searched for at once.
  await p.evaluate(() => {
    const word = document.querySelector("#words strong")!;
    getSelection()!.selectAllChildren(word);
  });
  await p.keyboard.press("Meta+f");
  assert.equal(await input.inputValue(), "жи");
  await bar.locator("button").last().click();
  assert.equal(await bar.count(), 0);

  // The search of all chats keeps its key, also over an open search.
  await p.keyboard.press("Meta+f");
  await input.waitFor();
  await p.keyboard.press("Meta+k");
  await p.locator("dialog[open]").waitFor();
  await p.keyboard.press("Meta+f");
  assert.equal(await bar.count(), 1);
  await p.keyboard.press("Escape");
};
