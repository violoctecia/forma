// The interface checks. They start a Forma of their own, with a free port and
// empty data, so the open one and its chats are never touched.
//   node tests/browser/check.ts                 everything
//   node tests/browser/check.ts search queue    only these
//   FORMA_WEBKIT=1 node tests/browser/check.ts   on the engine of Safari and Forma.app
//   FORMA_URL=http://… node tests/browser/check.ts   against a server that already runs
import { chromium, webkit } from "playwright-core";
import type { Browser, BrowserContext } from "playwright-core";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { ownServer } from "./own-server.ts";

const here = import.meta.dirname,
  root = join(here, "..", "..");
const wanted = process.argv.slice(2);
const checks = readdirSync(here)
  .filter((f) => f.endsWith(".spec.ts"))
  // One reads a trace of Chrome, the other answers a request that Playwright misses in WebKit.
  .filter((f) => !process.env.FORMA_WEBKIT || !["resize.spec.ts", "page-copy.spec.ts"].includes(f))
  .filter((f) => !wanted.length || wanted.includes(f.replace(/(\.spec)?\.ts$/, "")))
  // The long ones go first, or the last of them runs alone at the end.
  .sort((a, b) => statSync(join(here, b)).size - statSync(join(here, a)).size);
// Half the processor is left for the server and everything else that is open.
const browsers = Math.max(1, Math.min(6, availableParallelism() >> 1, checks.length));

const look = { viewport: { width: 1440, height: 900 }, locale: "ru-RU" };

// WebKit keeps attached files only in a profile on disk, so every check gets one.
async function openWebkit() {
  const profile = mkdtempSync(join(tmpdir(), "forma-webkit-"));
  const context = await webkit.launchPersistentContext(profile, look);
  context.on("close", () => rmSync(profile, { recursive: true, force: true, maxRetries: 5 }));
  return context;
}

async function run(browser: Browser | undefined, test: string, url: string) {
  const problems: string[] = [];
  let context: BrowserContext | undefined;
  const p = browser ? await browser.newPage(look) : await (context = await openWebkit()).newPage();
  try {
    p.setDefaultTimeout(4000);
    p.on("pageerror", (e) => {
      // WebKit reports a postponed resize and a request cut by leaving the page.
      if (process.env.FORMA_WEBKIT && /ResizeObserver loop|access control checks/.test(String(e)))
        return;
      problems.push(e.stack?.slice(0, 410) || String(e));
    });
    // The checks share a server. One must not start with the page of another.
    await p.route("**/__forma/sessions", (r) =>
      r.request().postDataJSON()?.action === "page" ? r.fulfill({ json: {} }) : r.fallback(),
    );
    // UI fixtures must never start a real Codex turn.
    await p.goto(url + "/?demo=1");
    await p.waitForTimeout(850);
    if (test === "sidebar.spec.ts")
      await p.screenshot({ path: process.env.FORMA_SCREENSHOT || join(root, "screen.png") });
    await (await import("./" + test)).default(p);
  } catch (e) {
    problems.push((e as Error).stack?.slice(0, 680) || String(e));
  } finally {
    await (context || p).close().catch(() => {});
  }
  return problems;
}

(async () => {
  if (!checks.length) throw Error("Нет таких проверок: " + wanted.join(", "));
  const server = process.env.FORMA_URL
    ? { url: new URL(process.env.FORMA_URL).origin, close() {} }
    : await ownServer();
  const queue = [...checks],
    failed: string[] = [];
  try {
    await Promise.all(
      Array.from({ length: browsers }, async () => {
        const browser = process.env.FORMA_WEBKIT
          ? undefined
          : await chromium.launch({
              channel: "chrome",
              // Exercise the case where the operating system always shows scrollbars.
              ignoreDefaultArgs: ["--hide-scrollbars"],
              args: ["--disable-features=OverlayScrollbar"],
            });
        try {
          for (let test; (test = queue.shift());) {
            const problems = await run(browser, test, server.url);
            if (!problems.length) continue;
            failed.push(test);
            console.log("\n✗ " + test + "\n" + problems.join("\n"));
          }
        } finally {
          await browser?.close();
        }
      }),
    );
  } finally {
    await server.close();
  }
  console.log(
    failed.length
      ? "\nНе прошли: " + failed.join(", ")
      : "\nИнтерфейс: прошли все проверки, " + checks.length,
  );
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.log(e.stack.slice(0, 680));
  process.exit(1);
});
