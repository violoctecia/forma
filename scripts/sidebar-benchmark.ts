// Run with "node scripts/sidebar-benchmark.ts [path-to-older-source]". The
// temporary Vite servers serve only the demo, without live provider plugins.
import { tmpdir } from "node:os";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import type { AddressInfo } from "node:net";
import { mkdtemp, realpath, symlink, cp, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { chromium } from "playwright-core";
import type { Store } from "../src/web/types.ts";
const current = join(import.meta.dirname, "..");
const baseline = process.argv[2];
const b = await chromium.launch({ channel: "chrome", headless: true });
const dirs: string[] = [],
  servers: ViteDevServer[] = [],
  all: unknown[] = [];
async function start(src: string) {
  // On macOS /var is a symlink. Vite resolves the real path before
  // checking the server's allow-list.
  const root = await mkdtemp(join(await realpath(tmpdir()), "forma-bench-"));
  dirs.push(root);
  await cp(src, root, {
    recursive: true,
    filter: (file) => !["node_modules", ".git", "dist"].includes(basename(file)),
  });
  await symlink(join(current, "node_modules"), join(root, "node_modules"));
  const server = await createServer({
    configFile: false,
    cacheDir: join(root, ".cache"),
    root,
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 0,
      hmr: false,
      watch: null,
      cors: false,
      fs: {
        allow: [root, join(current, "node_modules")],
      },
    },
  });
  await server.listen();
  servers.push(server);
  const url = "http://127.0.0.1:" + (server.httpServer!.address() as AddressInfo).port + "/?demo=1";
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto(url);
  await p.locator("#hide svg").waitFor({ timeout: 9000 });
  await p.close();
  return url;
}
async function run(url: string, name: string) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: Error[] = [];
  p.on("pageerror", (e) => errors.push(e));
  await p.goto(url);
  await p.waitForTimeout(870);
  const session = await p.context().newCDPSession(p);
  await session.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries(
      (await session.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]),
    );
  const measure = async () =>
    p.evaluate(async () => {
      const run = () =>
        new Promise((resolve) => {
          let prev = 0,
            frames: number[] = [],
            start: number,
            resizes = 0;
          const main = document.querySelector("main"),
            b = document.getElementById("hide");
          const obs = new ResizeObserver(() => resizes++);
          obs.observe(main!);
          function frame(now: number) {
            if (!prev) {
              start = now;
              b!.click();
            } else {
              frames.push(now - prev);
            }
            prev = now;
            if (now - start < 365) requestAnimationFrame(frame);
            else {
              obs.disconnect();
              resolve({
                frames: frames.length,
                peak: Math.round(Math.max(...frames)),
                lost: frames.filter((t) => t > 25).length,
                resizes,
              });
            }
          }
          requestAnimationFrame(frame);
        });
      let results = [];
      for (let i = 0; i < 6; i++) results.push(await run());
      return results;
    });

  await p.evaluate(() => {
    let st: Store = JSON.parse(localStorage.getItem("forma.samples.v1")!);
    for (const c of st.chats.filter((x) => ["brand", "visits"].includes(x.id))) {
      c.history = Array.from({ length: 200 }, (_, i) => [
        "Вопрос " + i,
        "В одном чате **можно работать** с несколькими проектами. Это текст для проверки переноса. ".repeat(
          6,
        ) + "\n\n- Пункт один\n- Пункт два\n- Пункт три.",
      ]).flat();
      c.session = "codex-" + crypto.randomUUID();
    }
    localStorage.setItem("forma.samples.v1", JSON.stringify(st));
  });
  await p.reload();
  await p.waitForTimeout(1150);

  const hist = await p.locator(".answer").count(),
    panels = await p.locator(".chat:visible").count();
  if (hist < 400 || panels !== 2) throw Error("Bad fixture " + hist + "/" + panels);
  for (const rate of [1, 4]) {
    await session.send("Emulation.setCPUThrottlingRate", { rate });
    let before = await metrics(),
      runs = await measure(),
      after = await metrics();
    let out = {
      name,
      rate,
      stats: Object.fromEntries(
        [
          "LayoutCount",
          "RecalcStyleCount",
          "LayoutDuration",
          "RecalcStyleDuration",
          "ScriptDuration",
          "TaskDuration",
        ].map((k) => [k, +(after[k] - before[k]).toFixed(3)]),
      ),
      runs,
    };
    if (errors.length) throw errors[0];
    all.push(out);
  }
  await p.close();
}
try {
  const before = baseline ? await start(baseline) : null,
    after = await start(current);
  // Interleave the two versions, so a warm browser doesn't favour one of them.
  for (const name of ["before", "after", "after", "before", "before", "after"]) {
    if (name === "before" && !before) continue;
    await run(name === "before" ? before! : after, name);
  }
  console.log(JSON.stringify(all, null, 2));
} finally {
  await b.close();
  for (const s of servers) await s.close();
  for (const d of dirs) await rm(d, { recursive: true, force: true });
}
