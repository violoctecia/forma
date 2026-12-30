import type { Page } from "playwright-core";
import assert from "node:assert/strict";

// What Safari and Forma.app draw differently from Chrome looks the same.
export default async (p: Page) => {
  await p.evaluate(async () => {
    const { markdown } = await import("/src/web/markdown/markdown.ts");
    const root = document.createElement("div");
    root.id = "engine";
    document.querySelector(".feed")!.append(root);
    const long = "long ".repeat(80);
    markdown(root, "```ts\n" + long + "\n```\n\n$$\n\\frac{126}{\\frac{4}{20}}\n$$\n\nText.", {});
  });
  // An answer keeps its width when it no longer fits.
  const widths = await p.evaluate(() => {
    const feed = document.querySelector<HTMLElement>(".feed")!,
      root = document.querySelector<HTMLElement>("#engine")!;
    const width = (height: string, others: string) => {
      for (const n of feed.children) if (n !== root) (n as HTMLElement).style.display = others;
      root.style.cssText = height;
      const box = root.getBoundingClientRect(),
        pane = feed.getBoundingClientRect();
      return [
        box.width,
        box.left - pane.left,
        pane.right - box.right,
        feed.scrollHeight > feed.clientHeight,
      ];
    };
    const short = width("height: 9px; overflow: hidden", "none"),
      long = width("min-height: 2000px", "");
    return { short, long };
  });
  assert.deepEqual([widths.short[3], widths.long[3]], [false, true]);
  assert.deepEqual(widths.short.slice(0, 3), widths.long.slice(0, 3));
  assert.equal(widths.long[1], widths.long[2], "The text stays in the middle");
  const root = p.locator("#engine");
  await root.locator(".katex").first().waitFor();

  const bars = await p.evaluate(() => {
    const feed = document.querySelector<HTMLElement>(".feed")!,
      pre = document.querySelector<HTMLElement>("#engine pre")!,
      formula = document.querySelector<HTMLElement>("#engine .md-math")!;
    return {
      feed: feed.offsetWidth - feed.clientWidth,
      pre: pre.offsetHeight - pre.clientHeight,
      formula: formula.offsetWidth - formula.clientWidth,
      cut: formula.scrollHeight - formula.clientHeight,
    };
  });
  assert.deepEqual(bars, { feed: 6, pre: 6, formula: 0, cut: 0 });

  // The names of chats are buttons, not text to select.
  assert.equal(
    await p
      .locator("nav .row")
      .first()
      .evaluate((n) => {
        const style = getComputedStyle(n);
        return style.userSelect || style.webkitUserSelect;
      }),
    "none",
  );

  const selected = await p.evaluate(async () => {
    getSelection()!.selectAllChildren(document.querySelector("#engine")!);
    await new Promise((r) => setTimeout(r, 50));
    const own = document.documentElement.classList.contains("own-selection"),
      size = CSS.highlights.get("forma-text")?.size;
    getSelection()!.removeAllRanges();
    await new Promise((r) => setTimeout(r, 50));
    return { own, size, after: CSS.highlights.get("forma-text")?.size };
  });
  assert.deepEqual(
    selected,
    process.env.FORMA_WEBKIT
      ? { own: true, size: 1, after: 0 }
      : { own: false, size: undefined, after: undefined },
  );
};
