import type { Locator, Page } from "playwright-core";
import assert from "node:assert/strict";
import project from "./fixtures/project.ts";
import type { Frame } from "../../src/shared/types.ts";
import clipboard from "./fixtures/clipboard.ts";
const body =
  "## Как прошли заказы\n\nИз **420 заказов** курьер доставил 126. По сравнению с прошлой неделей доля доставок выросла на `4,2 п. п.`\n\n| Статус | Заказы | Доля |\n| :--- | ---: | ---: |\n| Получены<br>ещё<BR />раз | 252 | 60 % |\n| Доставлены | 126 | 30 % |\n| Отменены | 42 | 10 % |\n\n### Как посчитать долю\n\n```ts\nconst orders = 420;\nconst deliveries = 126;\nconst percent = (deliveries / orders) * 100;\nconsole.log(`Доставлено: ${percent}%`);\n```\n\n> Повторные заказы учитываются отдельно. Подробнее в [описании метрики](https://example.com/report).\n\n$$\nP = \\frac{126}{420} \\times 100 = 30\\%\n$$\n\n```mermaid\nflowchart LR\n  A[Заказ] --> B{Доставка?}\n  B -->|Да| C[Курьер]\n  B -->|Нет| D[Магазин]\n```\n\n- [x] Проверить цифры\n- [ ] Уточнить данные за пятницу\n";
const prefix = "## Таблица и код\n\nЭто **жирный** и *курсив*, ~~ошибка~~.\n\n";
const suffix = [
  "```\n! cd ~/Desktop/example/worktrees/long-project-name && printf 'test'\n```",
  "Пример `<br>`.",
  "[путь](/Users/example/index.ts#L24) [нельзя](javascript:alert(123))",
  "![Миниатюра](https://example.invalid/preview.png)",
  '<img src="https://example.invalid/script.png" onerror="alert(9)" />',
  "<script>window.__injected=1</script>",
  "После диаграммы та же **строка**.",
].join("\n\n");

export default async (p: Page) => {
  const lists = await p.evaluate(async () => {
    const { markdown } = await import("/src/web/markdown/markdown.ts");
    const root = document.createElement("div");
    const sample =
      "**Начало**\n1. Один\n2. Два\n   - Деталь\n\n**Стоит разобрать**\n3. Три\n4. Четыре\n\n**Позже**\n5. Пять";
    const literal = "**Пример**\n3. Текст";
    const raw = sample + "\n\n```text\n" + literal + "\n```\n\nОбычный текст\n3. Продолжение";
    markdown(root, sample.slice(0, sample.indexOf("3.") + 2), { pending: true });
    return [true, false].map((pending) => {
      markdown(root, raw, { pending });
      return [
        Array.from(root.querySelectorAll("ol"), (ol) => [ol.start, ol.children.length]),
        root.querySelectorAll("li ul li").length,
        root.querySelector("pre")!.textContent.trim() === literal,
      ];
    });
  });
  for (const result of lists)
    assert.deepEqual(result, [
      [
        [1, 2],
        [3, 2],
        [5, 1],
      ],
      1,
      true,
    ]);
  const url = new URL("/", p.url());
  const external: string[] = [];
  await clipboard(p);
  await p.route("https://example.invalid/**", (route) => {
    external.push(route.request().url());
    return route.abort();
  });
  // A local stream with explicit pause points, never a real provider turn.
  await p.route("**/__forma/codex", (route) => route.abort());
  await p.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (url, opts) => {
      if (url !== "/__forma/codex") return original(url, opts);
      const payload = JSON.parse(opts!.body as string);
      if (payload.status) return Promise.resolve(new Response('{"connected":true}\n'));
      window.__input = payload.text;
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              window.__push = (evt: Frame) => {
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify({
                      item: "msg-rich",
                      turnId: "turn-rich",
                      model: "test",
                      ...evt,
                    }) + "\n",
                  ),
                );
                if (evt.done) controller.close();
              };
            },
          }),
        ),
      );
    };
  });
  await project(p);
  await p.goto(url.href);
  await p.locator("footer .connected").waitFor();
  await p.locator(".shortcuts button").first().click();
  const id = await p.locator(".chat:has(.welcome)").getAttribute("id");
  const chat = p.locator("#" + id);
  const input = chat.locator(".form textarea");
  const md = chat.locator(".answer .markdown").first();
  const send = async (evt: Frame) => p.evaluate((e) => window.__push(e), evt);
  const stable = () => md.evaluate((el) => el.firstElementChild === window.__firstBlock);
  await input.fill("Markdown");
  await input.press("Enter");
  await p.waitForFunction(() => window.__push !== undefined);
  await send({ delta: prefix + body.slice(0, 85) });
  await md.locator("h2").first().waitFor();
  await md.evaluate((el) => (window.__firstBlock = el.firstElementChild));
  const cut = body.indexOf("const deliveries");
  await send({ delta: body.slice(85, cut) });
  await md.locator("pre code").first().waitFor();
  assert.ok(await stable());
  await send({ delta: body.slice(cut) + suffix });
  await md.locator("strong").filter({ hasText: "строка" }).first().waitFor();
  assert.ok(await stable());
  assert.equal(await md.locator("td br").count(), 2);
  const raw = prefix + body + suffix;
  await send({ text: raw, done: true });
  await chat.locator(".answer-meta").waitFor();
  assert.ok(await stable());
  assert.equal(await md.locator("table tbody tr").count(), 3);
  assert.equal(await md.locator("td br").count(), 2);
  assert.equal(await md.locator("code").filter({ hasText: "<br>" }).count(), 1);
  assert.equal(await md.locator("input[type=checkbox]:disabled").count(), 2);
  assert.equal(await md.locator("blockquote a[target=_blank][rel~=noopener]").count(), 1);
  assert.ok(await md.locator(".md-path").count());
  const font = (loc: Locator) => loc.first().evaluate((el) => getComputedStyle(el).fontFamily);
  const uiFont = await font(input);
  for (const selector of [".md-path", "th", "td", ".md-language"])
    assert.equal(await font(md.locator(selector)), uiFont, selector);
  assert.match(await font(md.locator("p code")), /monospace/);
  assert.match(await font(md.locator("pre code")), /monospace/);
  await md.locator(".md-path").first().click();
  assert.equal(await font(p.locator("dialog .md-file-path")), uiFont);
  await p.keyboard.press("Escape");
  assert.equal(await md.locator("script,[onerror],a[href^=javascript]").count(), 0);
  assert.ok(!(await p.evaluate(() => window.__injected)));
  assert.deepEqual(external, []);
  await md.locator(".katex").first().waitFor({ timeout: 8000 });
  const chart = md.locator(".md-diagram img");
  await chart.waitFor({ timeout: 8000 });
  await md.locator(".md-switch").click();
  assert.ok(await chart.isHidden());
  await md.locator(".md-switch").click();
  assert.ok(await chart.isVisible());
  await md.locator(".md-diagram").click();
  await p.locator("dialog[open] img").waitFor();
  await p.keyboard.press("Escape");
  const code = md.locator(".md-block").first();
  assert.ok((await code.locator("code span").count()) > 3);
  const copy = code.getByLabel("Скопировать код");
  await copy.click();
  assert.equal(
    await p.evaluate(() => navigator.clipboard.readText()),
    raw.split("```ts\n")[1].split("\n```")[0],
  );
  await code.getByLabel("Переносить строки").click();
  assert.equal(
    await code.locator("pre").evaluate((e) => getComputedStyle(e).whiteSpace),
    "pre-wrap",
  );
  await chat.getByLabel("Скопировать ответ").click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), raw);
  const color = () =>
    code
      .locator("code span")
      .first()
      .evaluate((n) => getComputedStyle(n).color);
  const before = await color();
  await p.getByRole("button", { name: "Настройки", exact: true }).click();
  await p.getByRole("radio", { name: "Тёмная" }).click();
  await p.keyboard.press("Escape");
  assert.notEqual(await color(), before);
  await p.setViewportSize({ width: 960, height: 705 });
  const command = md.locator(".md-bang");
  assert.equal(await command.locator(".md-language").count(), 0);
  await command.getByLabel("Скопировать код").click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), suffix.split("\n")[1]);
  assert.ok(await command.locator("pre").evaluate((el) => el.scrollWidth <= el.clientWidth));
  // A quote across highlighted tokens must omit the language & controls.
  await code.locator("code").evaluate((node) => {
    const r = document.createRange();
    r.selectNodeContents(node);
    const s = getSelection();
    s!.removeAllRanges();
    s!.addRange(r);
    node.scrollIntoView({ block: "center" });
  });
  await chat.getByRole("button", { name: "Ответить", exact: true }).click();
  await input.click();
  const quote = chat.locator(".tokens .quote");
  assert.equal(await quote.textContent(), raw.split("```ts\n")[1].split("\n```")[0]);
  await p.reload();
  await chat.locator(".feed").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await quote.locator(".token-body").click();
  await chat.locator(".annotation-editor textarea").waitFor();
  assert.ok(await p.evaluate(() => CSS.highlights.get("forma-editing")!.size > 3));
  assert.ok(
    await chat.evaluate((root) => {
      const mark = ([...CSS.highlights.get("forma-editing")!][0] as Range).getBoundingClientRect();
      return (
        mark.bottom <= root.querySelector(".form")!.getBoundingClientRect().top &&
        mark.top >= root.querySelector(".feed")!.getBoundingClientRect().top
      );
    }),
  );
  await p.keyboard.press("Escape");
  assert.ok(await chat.locator(".feed").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  // Also quote text before every code block and after the rendered formula.
  // The former still gets contentOffsets, the latter has three distinct ranges.
  await md.locator(".katex").first().waitFor({ timeout: 8000 });
  for (const word of ["жирный", "строка"]) {
    const phrase = md.locator("strong").filter({ hasText: word }).first();
    await phrase.scrollIntoViewIfNeeded();
    await phrase.selectText();
    await chat.getByRole("button", { name: "Ответить", exact: true }).click();
    await chat.getByRole("button", { name: "Готово", exact: true }).click();
  }
  assert.equal(await quote.count(), 3);
  const refs = await p.evaluate(async () => {
    const { st } = await import("/src/web/state.ts");
    return st.chats.find((c) => c.context?.length === 3)!.context;
  });
  const [ref, early, late] = refs!;
  await input.fill("Объясни.");
  await input.press("Enter");
  await p.waitForFunction(() => !!window.__input);
  const { formatReply } = await import("../../src/shared/reply-format.ts");
  assert.equal(await p.evaluate(() => window.__input), formatReply(refs!, "Объясни."));
  assert.equal(ref.source!.messageId, "msg-rich");
  assert.ok(ref.source!.bodyOffsets!.startOffset! < ref.source!.startOffset!);
  assert.deepEqual(early.source!.contentOffsets, early.source!.bodyOffsets);
  assert.equal(early.source!.startOffset, early.source!.bodyOffsets!.startOffset);
  assert.ok(late.source!.contentOffsets!.startOffset! < late.source!.startOffset!);
  assert.ok(late.source!.bodyOffsets!.startOffset! < late.source!.contentOffsets!.startOffset!);
  for (const item of [ref, early, late]) {
    for (const range of [item.source!.contentOffsets, item.source!.bodyOffsets])
      assert.equal(range!.endOffset! - range!.startOffset!, item.text!.length);
  }
  const marker = ':codex-annotation{index="1" id="' + ref.id + '"}';
  const answer = marker + " **Ссылка**\n\n`" + marker + "`";
  await send({ text: answer, item: "msg-2", turnId: "turn-2", done: true });
  const last = chat.locator(".answer").last();
  await last.locator(".annotation-link").waitFor();
  assert.equal(await last.locator("code").textContent(), marker);
  assert.equal(await last.locator(".annotation-link").count(), 1);
  console.log(
    "OK — incremental DOM, KaTeX, Mermaid, code, clipboard, links, rich selection and reload",
  );
};
