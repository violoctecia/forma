// The server inside Forma.app: the built page and Forma's own requests, without Vite.
//   FORMA_DATA_DIR=<folder> node server.js <folder of the page> <port>
import { createReadStream, mkdirSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import type { Connect } from "vite";
import { shellEnvironment } from "./shell-environment.ts";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};
const root = resolve(process.argv[2]),
  port = Number(process.argv[3]),
  data = process.env.FORMA_DATA_DIR!;
// Agents start here when a request has no project of its own. Not in the app,
// which can be replaced while it runs.
const work = join(data, "work");
mkdirSync(work, { recursive: true, mode: 0o700 });

async function page(req: IncomingMessage, res: ServerResponse) {
  const { pathname } = new URL(req.url!, "http://127.0.0.1");
  // join() resolves "..", so the check below sees the real place.
  const path = join(root, pathname === "/" ? "index.html" : decodeURIComponent(pathname));
  const type = types[extname(path)];
  const file = type && path.startsWith(root + "/") && (await stat(path).catch(() => undefined));
  if (!file || !file.isFile() || (req.method !== "GET" && req.method !== "HEAD"))
    return res.writeHead(404).end();
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": file.size,
    // Built files carry a hash in their names.
    "Cache-Control": pathname.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(path)
    .on("error", () => res.destroy())
    .pipe(res);
}

const server = createServer();
// The page opens at once. Its requests wait for the environment of the shell, and
// so does the code behind them, which reads some of it as soon as it loads.
const app = !!process.env.FORMA_APP;
delete process.env.FORMA_APP;
const ready = (async () => {
  if (app) Object.assign(process.env, await shellEnvironment(), { FORMA_DATA_DIR: data });
  const { bridge } = await import("./server.ts");
  return new Promise<Connect.NextHandleFunction>((use) =>
    bridge({ config: { root: work }, httpServer: server, middlewares: { use } }),
  );
})();
ready.catch((error) => {
  console.error(error);
  process.exit(1);
});
server.on("request", async (req, res) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  );
  // Another site can point its name at this address.
  if (req.headers.host !== "127.0.0.1:" + port) return res.writeHead(403).end();
  try {
    if (!req.url!.startsWith("/__forma/")) return await page(req, res);
    const answer = await ready;
    await answer(req, res, () => res.writeHead(404).end());
  } catch {
    // A broken address, or a request that was cut.
    res.destroy();
  }
});
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.message);
  process.exit(error.code === "EADDRINUSE" ? 98 : 1);
});
server.listen(port, "127.0.0.1", () => console.log("Forma: http://127.0.0.1:" + port + "/"));

function stop() {
  server.close(() => process.exit());
  server.closeAllConnections();
}
// Forma.app holds the other end of this pipe. It closes even when the app crashes.
if (app) process.stdin.on("end", stop).resume();
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
