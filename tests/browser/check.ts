// The interface checks. They start a Forma of their own, with a free port and
// empty data, so the open one and its chats are never touched.
//   node tests/browser/check.ts                 everything
//   node tests/browser/check.ts search queue    only these
//   FORMA_URL=http://… node tests/browser/check.ts   against a server that already runs
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { readdirSync, statSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { ownServer } from "./own-server.ts";

const here = import.meta.dirname,
  root = join(here, "..", "..");
const wanted = process.argv.slice(2);
const checks = readdirSync(here)
  .filter((f) => f.endsWith(".spec.ts"))
  .filter((f) => !wanted.length || wanted.includes(f.replace(/(\.spec)?\.ts$/, "")))
  // The long ones go first, or the last of them runs alone at the end.
  .sort((a, b) => statSync(join(here, b)).size - statSync(join(here, a)).size);
// Half the processor is left for the server and everything else that is open.
const browsers = Math.max(1, Math.min(6, availableParallelism() >> 1, checks.length));

async function run(browser: Browser, test: string, url: string) {
  const problems: string[] = [];
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "ru-RU",
  });
  try {
    p.setDefaultTimeout(4000);
    p.on("pageerror", (e) => problems.push(e.stack?.slice(0, 410) || String(e)));
    // UI fixtures must never start a real Codex turn.
    await p.goto(url + "/?demo=1");
    await p.waitForTimeout(850);
    if (test === "sidebar.spec.ts")
      await p.screenshot({ path: process.env.FORMA_SCREENSHOT || join(root, "screen.png") });
    await (await import("./" + test)).default(p);
  } catch (e) {
    problems.push((e as Error).stack?.slice(0, 680) || String(e));
  } finally {
    await p.close().catch(() => {});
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
        const browser = await chromium.launch({
          channel: "chrome",
          headless: true,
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
          await browser.close();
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
