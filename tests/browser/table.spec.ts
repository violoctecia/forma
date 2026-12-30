import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import clipboard from "./fixtures/clipboard.ts";

export default async (p: Page) => {
  await clipboard(p);
  const text = [
    "| День | Примечание | Доля |",
    "| --- | :---: | ---: |",
    '| **Среда** | Ответ "да", дважды | 7,5% |',
    "| Пятница | A\\|B | 10% |",
  ].join("\n");
  await p.evaluate(async (value) => {
    const { markdown } = await import("/src/web/markdown/markdown.ts");
    const root = document.createElement("div");
    root.className = "text";
    root.id = "sample";
    root.style.cssText =
      "position:fixed;z-index:50;top:20px;left:20px;width:160px;background:var(--bg)";
    document.body.append(root);
    markdown(root, value, {});
  }, text);
  const trigger = p.locator("#sample .table-copy");
  const scroll = p.locator("#sample .md-table");
  assert.ok(await scroll.evaluate((t) => t.scrollWidth > t.clientWidth));
  const cell = scroll.locator("tbody td").first();
  const background = () => cell.evaluate((el) => getComputedStyle(el).backgroundColor);
  const before = await background();
  await cell.hover();
  assert.equal(await background(), before);
  assert.equal(await cell.evaluate((el) => getComputedStyle(el).fontSize), "13px");
  for (const [i, format] of ["Markdown", "CSV", "HTML", "чатов", "PNG"].entries()) {
    await trigger.click();
    const menu = p.locator(".table-menu");
    assert.equal(await menu.locator("button").count(), 5);
    assert.ok((await menu.boundingBox())!.width < 240);
    await menu.getByRole("menuitem", { name: new RegExp(format) }).click();
    await trigger.locator("svg").waitFor();
    await p.waitForFunction(async (i) => {
      const [item] = await navigator.clipboard.read();
      if (i === 4) return item?.types.includes("image/png");
      const s = await navigator.clipboard.readText();
      return s.startsWith(["| День", "День,", "<table>", "```"][i]);
    }, i);
    const out = await p.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      if (item.types.includes("image/png")) {
        const bitmap = await createImageBitmap(await item.getType("image/png"));
        return { width: bitmap.width };
      }
      return {
        text: await navigator.clipboard.readText(),
        html: item.types.includes("text/html") && (await (await item.getType("text/html")).text()),
      };
    });
    if (i === 0) assert.equal(out.text, text);
    if (i === 1) assert.ok(out.text!.includes('Среда,"Ответ ""да"", дважды","7,5%"'));
    if (i === 2) assert.ok((out.html as string).includes("<strong>Среда</strong>"));
    if (i === 3) assert.ok((out.html as string).includes("<pre") && out.text!.includes("A|B"));
    if (i === 4) assert.ok(out.width! >= (await scroll.evaluate((t) => t.scrollWidth * 2)));
  }
  console.log("OK — narrow table, five clipboard formats and full-width PNG");
};
