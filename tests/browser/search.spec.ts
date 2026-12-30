import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { SearchHit } from "../../src/shared/types.ts";
import { randomUUID } from "node:crypto";

export default async (p: Page) => {
  const ids = [0, 1].map(() => "claude-" + randomUUID());
  const long = Array.from({ length: 90 }, (_, i) => [
    { role: "user", id: "q" + i, text: "Вопрос " + i },
    {
      role: "assistant",
      id: "a" + i,
      turnId: "t" + i,
      text: ("Ответ " + i + " подробно. ").repeat(12 + (i % 5) * 9),
    },
  ]).flat();
  long[40].text = "Где лежит Тёплый кеш?";
  long[121].text = "Нашёл **тёплый** кеш в `__init__.py`";
  const histories = [
    [
      { role: "user", id: "x", text: "Привет" },
      { role: "assistant", id: "y", turnId: "z", text: "Слушаю" },
    ],
    long,
  ];
  let hit: SearchHit | null = { id: ids[1], message: "q20", snippet: "Где лежит Тёплый кеш?" };
  const asked: string[] = [];
  await p.route("**/__forma/**", (route) => {
    const data = route.request().postDataJSON();
    const send = (x: unknown) =>
      route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify(x) + "\n" });
    if (data.status) return send({ connected: true, sessions: true });
    if (data.action === "list")
      return send({
        ready: { Claude: true, Codex: true },
        sessions: ids.map((id, i) => ({
          id,
          agent: "Claude",
          title: i ? "Длинный чат" : "Короткий чат",
          project: "Поиск",
          updated: 9 - i,
        })),
      });
    if (data.action === "credentials") return send({ claude: true });
    if (data.action === "search") {
      asked.push(data.q);
      return send({ hits: hit ? [hit] : [] });
    }
    if (data.action === "read")
      return send({
        rev: "1",
        busy: false,
        canSend: true,
        tasks: [],
        ...(data.rev === "1" ? {} : { messages: histories[ids.indexOf(data.id)] }),
      });
    return send({});
  });
  p.setDefaultTimeout(7500);
  await p.goto(new URL("/#chat=" + ids[0], p.url()).href);
  await p
    .locator("#chat-" + ids[0])
    .getByText("Слушаю")
    .waitFor();
  const pane = p.locator("#chat-" + ids[1]);
  const input = p.locator("dialog input"),
    rows = p.locator("dialog .results button");
  const inView = (id: string) =>
    p.waitForFunction(
      ([chat, id]) => {
        const feed = document.querySelector("#chat-" + chat + " .feed");
        const node = feed?.querySelector('[data-message-id="' + id + '"]');
        if (!node) return false;
        const a = feed!.getBoundingClientRect(),
          b = node.getBoundingClientRect();
        return b.top < a.bottom - 40 && b.bottom > a.top + 40;
      },
      [ids[1], id],
    );
  const open = async (text: string) => {
    await p.keyboard.press("Meta+k");
    await input.fill(text);
  };

  // The chat was never opened: its history arrives after the click.
  await open("  теплый   КЕШ ");
  await rows.waitFor();
  assert.deepEqual(asked, ["теплый кеш"]);
  assert.equal(await rows.count(), 1);
  assert.deepEqual(await rows.locator("mark").allInnerTexts(), ["Тёплый", "кеш"]);
  await input.press("Enter");
  await pane.locator('.user[data-message-id="q20"].found').waitFor();
  await inView("q20");
  await p.waitForTimeout(2100);
  await inView("q20");
  assert.equal(await pane.locator(".found").count(), 0);
  assert.equal(
    await pane
      .locator("textarea")
      .first()
      .evaluate((e) => e === document.activeElement),
    true,
  );

  // Already open: another hit moves the feed there.
  hit = { id: ids[1], message: "a60", snippet: "Нашёл тёплый кеш в __init__.py" };
  await open("__init__.py");
  await rows.locator("mark").waitFor();
  await input.press("Enter");
  await inView("a60");

  // The index has not answered: the loaded history still leads to a message.
  hit = null;
  await open("лежит кеш");
  await rows.locator("mark").first().waitFor();
  await input.press("Enter");
  await inView("q20");

  // A title match opens the chat where it was left.
  const top = () => pane.locator(".feed").evaluate((e) => e.scrollTop);
  await p.waitForTimeout(300);
  const before = await top();
  await open("длинный чат");
  await rows.waitFor();
  assert.equal(await rows.locator("mark").count(), 0);
  await input.press("Enter");
  await p.waitForTimeout(300);
  assert.ok(Math.abs((await top()) - before) < 2);

  // Markup in a message is shown as text.
  hit = { id: ids[1], message: "a60", snippet: '<img src=x onerror="window.bad=1"> метка' };
  await open("метка");
  await rows.locator("mark").waitFor();
  assert.match(await rows.innerText(), /<img src=x/);
  assert.equal(await p.evaluate(() => window.bad), undefined);
  await p.keyboard.press("Escape");
  console.log(
    "OK — search by several words, original spelling, jump to a message and safe excerpts",
  );
};
