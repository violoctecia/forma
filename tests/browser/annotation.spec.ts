import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Frame } from "../../src/shared/types.ts";
import project from "./fixtures/project.ts";
import hover from "./fixtures/hover.ts";

export default async (p: Page) => {
  const original = "🌿 липа, сосна и липа.";
  const requests: string[] = [];
  let refs;
  // Exercise the live client but intercept every call to the local bridge.
  await p.route("**/__forma/codex", async (route) => {
    const data = route.request().postDataJSON();
    const stream = (...rows: Frame[]) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: rows.map((r) => JSON.stringify(r) + "\n").join(""),
      });
    if (data.status) return stream({ connected: true });
    const n = requests.push(data.text);
    let text = original;
    if (n === 2) {
      text = "Принято.";
    }
    return stream(
      { model: "gpt-test", effort: "medium" },
      { item: "msg-" + n, turnId: "turn-" + n, delta: text.slice(0, 10) },
      { item: "msg-" + n, turnId: "turn-" + n, done: true, text },
    );
  });
  await project(p);
  await p.goto(new URL("/", p.url()).href);
  await p.locator("footer .connected").waitFor();
  await p.locator(".shortcuts button").first().click();
  const id = await p.locator(".chat:has(.welcome)").getAttribute("id");
  const pane = p.locator("#" + id);
  const input = pane.locator(".form textarea");
  const source = pane.locator(".answer .text").first();
  const field = pane.locator(".annotation-editor textarea");
  const tokens = pane.locator(".tokens .quote");
  await input.fill("Перечисли деревья.");
  await input.press("Enter");
  await pane.locator(".answer-meta").first().waitFor();
  assert.deepEqual(requests, ["Перечисли деревья."]);
  const offsets = [original.indexOf("липа"), original.lastIndexOf("липа")];
  const notes = ["Замени на берёзу", "Оставь как есть"];
  const editor = pane.locator(".annotation-editor");
  const position = () => editor.evaluate((el: HTMLElement) => [el.offsetLeft, el.offsetTop]);
  const initial = [];
  for (const i of [0, 1]) {
    await source.evaluate((el, start) => {
      const node = el.querySelector("p")!.firstChild;
      getSelection()!.setBaseAndExtent(node!, start, node!, start + 4);
    }, offsets[i]);
    await pane.getByRole("button", { name: "Ответить", exact: true }).click();
    initial.push(await position());
    await field.fill(notes[i]);
    await field.press("Enter");
  }
  assert.equal(await tokens.count(), 2);
  assert.equal(requests.length, 1);
  await p.reload();
  await tokens.nth(1).waitFor();
  assert.equal(await pane.locator(".annotation-pin").count(), 2);
  const cards = tokens.locator(".token-body");
  // Start in the left padding, as when selecting an entire quote.
  await input.focus();
  await cards.first().hover();
  const tip = p.locator("#tip");
  await hover(p, cards.first(), tip);
  const caption = tip.locator(".tip-body > span");
  const rect = await caption.boundingBox();
  await p.mouse.move(rect!.x - 4, rect!.y + 7);
  await p.mouse.down();
  await p.mouse.move(rect!.x + rect!.width - 1, rect!.y + rect!.height - 7, { steps: 10 });
  await p.mouse.up();
  assert.equal(await p.evaluate(() => getSelection()!.toString()), await caption.innerText());
  await p.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  assert.equal(await tokens.locator("button").count(), 4);
  assert.equal(await tokens.locator("[data-number]").count(), 0);
  assert.equal(
    await cards.first().evaluate((n) => getComputedStyle(n, "::before").content),
    "none",
  );
  for (const i of [1, 0]) {
    await cards.nth(i).click();
    assert.equal(await field.inputValue(), notes[i]);
    assert.deepEqual(await position(), initial[i]);
    assert.equal(
      await p.evaluate(() => [...CSS.highlights.get("forma-editing")!][0].startOffset),
      offsets[i],
    );
    await field.fill("Отмена");
    await field.press("Escape");
  }
  await cards.nth(1).click();
  notes[1] = "Не меняй";
  await field.fill(notes[1]);
  await cards.first().click();
  assert.equal(await field.inputValue(), notes[0]);
  await field.press("Shift+Enter");
  await field.pressSequentially("!");
  await field.press("Enter");
  notes[0] += "\n!";
  assert.equal(await tokens.count(), 2);
  assert.equal(await cards.first().locator(".quote-comment").textContent(), notes[0]);
  refs = await p.evaluate(async () => {
    const { st } = await import("/src/web/state.ts");
    return st.chats.find((c) => c.context?.length === 2)!.context;
  });
  await pane.locator(".send").click();
  const sent = pane.locator(".sent-context .token.quote .token-body");
  assert.deepEqual(
    await pane.locator(".sent-context .quote > .quote-comment").allTextContents(),
    notes,
  );
  assert.equal(await sent.locator(".quote-comment").count(), 0);
  assert.equal(
    await sent.first().evaluate((el) => getComputedStyle(el, "::before").content),
    "none",
  );
  await sent.first().click();
  assert.equal(await editor.count(), 0);
  const links = sent;
  await p.waitForFunction(() => document.body.innerText.includes("Принято."));
  assert.equal(await tokens.count(), 0);
  assert.equal(await pane.locator(".annotation-pin").count(), 0);
  const { formatReply } = await import("../../src/shared/reply-format.ts");
  assert.equal(requests[1], formatReply(refs!, ""));
  assert.doesNotMatch(requests[1], /codex|Offset|turnId/i);
  assert.notEqual(refs![0].id, refs![1].id);
  assert.ok(!requests[1].includes("сосна"));
  await p.reload();
  await links.nth(1).waitFor();
  assert.ok(!(await pane.innerText()).includes(":codex-annotation"));
  for (const i of [1, 0]) {
    const startOffset = offsets[i],
      endOffset = startOffset + 4;
    assert.deepEqual(
      {
        id: refs![i].id,
        text: refs![i].text,
        annotation: refs![i].annotation,
        source: refs![i].source,
      },
      {
        id: refs![i].id,
        text: "липа",
        annotation: notes[i],
        source: {
          bodyOffsets: { startOffset, endOffset },
          messageId: "msg-1",
          turnId: "turn-1",
          startOffset,
          endOffset,
        },
      },
    );
    await links.nth(i).click();
    assert.equal(
      await p.evaluate(() => [...CSS.highlights.get("forma-focus")!][0].startOffset),
      startOffset,
    );
  }
  // Move the first occurrence onto the second's old position. The link must
  // still find the second one, even with whitespace and layout changes.
  await source.evaluate((el, shift) => {
    const node = el.querySelector("p")!.firstChild as Text;
    node.data = "—".repeat(shift) + node.data.replace(", ", ",   ");
  }, offsets[1] - offsets[0]);
  await links.nth(1).click();
  assert.equal(
    await p.evaluate(() => [...CSS.highlights.get("forma-focus")!][0].startOffset),
    2 * offsets[1] - offsets[0] + 2,
  );
  await source.evaluate((el) => {
    const node = el.querySelector("p")!.firstChild as Text;
    node.data += " " + node.data;
  });
  await links.nth(1).click();
  assert.equal(await p.evaluate(() => CSS.highlights.get("forma-focus")!.size), 0);
  console.log("OK — repeated quotes, draft, payload, shifted and ambiguous links");
};
