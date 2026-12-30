// The interface checks. They start a Forma of their own, with a free port and
// empty data, so the open one and its chats are never touched.
//   node tests/browser/check.ts                 everything
//   node tests/browser/check.ts search queue    only these
//   FORMA_URL=http://… node tests/browser/check.ts   against a server that already runs
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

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

async function ownServer() {
  const data = mkdtempSync(join(tmpdir(), "forma-check-"));
  Object.assign(process.env, {
    FORMA_DATA_DIR: join(data, "forma"),
    CODEX_HOME: join(data, "codex"),
    CLAUDE_CONFIG_DIR: join(data, "claude"),
  });
  process.once("exit", () => rmSync(data, { recursive: true, force: true }));
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
  const { createServer } = await import("vite");
  const server = await createServer({
    root,
    // Sharing the cache would swap files under the open Forma.
    cacheDir: join(root, "node_modules", ".vite-check"),
    logLevel: "warn",
    // An edit made meanwhile must not reload a page in the middle of a check.
    server: { port: 0, watch: null, hmr: false },
  });
  await server.listen();
  return {
    url: "http://127.0.0.1:" + (server.httpServer!.address() as AddressInfo).port,
    close: () => server.close(),
  };
}

async function run(browser: Browser, test: string, url: string) {
  const problems: string[] = [];
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
