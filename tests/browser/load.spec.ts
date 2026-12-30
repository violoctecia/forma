import type { Page } from "playwright-core";
import assert from "node:assert/strict";

const text = [
  "```ts\nconst orders = 420;\n```",
  "$$\nx^2 + 1\n$$",
  "```mermaid\nflowchart LR\n  A[Order] --> B[Answer]\n```",
  "```mermaid\nflowchart LR\n  A[Call --> --> B\n```",
].join("\n\n");

// Colours, formulas and diagrams come by themselves after the server was away.
export default async (p: Page) => {
  let blocked: RegExp | undefined,
    refused = 0;
  await p.route("**/*", (r) => {
    if (!blocked?.test(r.request().url())) return r.fallback();
    refused++;
    return r.abort();
  });
  await p.reload();
  await p.waitForTimeout(850);
  const show = (id: string) =>
    p.evaluate(
      async ([id, text]) => {
        const { markdown } = await import("/src/web/markdown/markdown.ts");
        const root = document.createElement("div");
        root.id = id!;
        root.style.cssText = "position:fixed;inset:0;z-index:99;overflow:auto;background:canvas";
        document.body.append(root);
        markdown(root, text!, {});
      },
      [id, text],
    );
  const lit = "pre code span[style*='--lit']";

  // The server is away for everything, the check of the server included.
  blocked = /./;
  await show("away");
  const away = p.locator("#away");
  await p.waitForTimeout(600);
  assert.ok(refused, "The page asked for the missing parts");
  assert.match(await away.innerText(), /const orders = 420;[^]*x\^2 \+ 1[^]*A\[Order\] --> B/);
  assert.equal(await away.locator(lit + ", .katex, .md-diagram, .md-bad-diagram").count(), 0);
  blocked = undefined;
  await away.locator(lit).first().waitFor({ timeout: 15000 });
  await away.locator(".katex").first().waitFor({ timeout: 15000 });
  await away.locator(".md-diagram img").waitFor({ timeout: 15000 });
  // A diagram with a mistake says so once and leaves its text.
  await away.locator(".md-bad-diagram").waitFor({ timeout: 15000 });
  assert.equal(await away.locator(".md-diagram").count(), 1);
  assert.equal(await away.locator(".md-bad-diagram").count(), 1);

  // One file fails while the server answers. The next message tries again.
  blocked = /highlights\.wasm$/;
  refused = 0;
  await p.reload();
  await p.waitForTimeout(850);
  await show("failed");
  await p.waitForTimeout(600);
  assert.ok(refused >= 2, "The file is asked for twice");
  assert.equal(await p.locator("#failed").locator(lit).count(), 0);
  blocked = undefined;
  await show("next");
  await p.locator("#next").locator(lit).first().waitFor();
};
