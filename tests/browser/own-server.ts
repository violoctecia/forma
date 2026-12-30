// A Forma with a free port and empty data, for checks and pictures.
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");

export async function ownServer() {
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
    cacheDir: join(root, "node_modules", process.env.FORMA_WEBKIT ? ".vite-webkit" : ".vite-check"),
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
