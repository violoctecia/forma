import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageCopy } from "../../src/server/page-copy.ts";
import { shellEnvironment } from "../../src/server/shell-environment.ts";
import { turns, type TurnRequest } from "../../src/server/sessions/turn-stream.ts";

const folder = (t: test.TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "forma-app-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const script = (dir: string, body: string) => {
  const file = join(dir, "shell");
  writeFileSync(file, "#!/bin/sh\n" + body);
  chmodSync(file, 0o755);
  return file;
};

test("an app takes the environment of the login shell", async (t) => {
  const dir = folder(t);
  // Greetings, values of several lines and a program left in the background.
  const noisy = script(
    dir,
    'echo "Hello PATH=/wrong"\nexport PATH="/mine:$PATH" KEY="a=b\nc"\nsleep 20 &\neval "$2"\n',
  );
  const started = Date.now(),
    found = await shellEnvironment(noisy, 6000);
  assert.ok(Date.now() - started < 5000);
  assert.equal(found.KEY, "a=b\nc");
  assert.ok(found.PATH.startsWith("/mine:"));
  assert.ok(!("PWD" in found) && !("SHLVL" in found));
});
test("a shell that hangs or fails still leaves a usable PATH", async (t) => {
  const dir = folder(t);
  for (const shell of [
    script(dir, "sleep 20\n"),
    script(folder(t), "exit 3\n"),
    "/no/such/shell",
  ]) {
    const started = Date.now(),
      found = await shellEnvironment(shell, 400);
    assert.ok(Date.now() - started < 3000);
    assert.ok(found.PATH.includes("/usr/bin"));
  }
});

test("the page's copy survives a restart and ignores what is not a page", async (t) => {
  const dir = join(folder(t), "data"),
    copy = pageCopy(dir);
  assert.deepEqual(await copy.read(), {});
  const [first, last] = await Promise.all([
    copy.save({ "forma.demo.v1": "old" }),
    copy.save({ "forma.demo.v1": '{"pin":[]}', "forma.language": "ru" }),
  ]);
  assert.ok(first && last);
  assert.deepEqual(await pageCopy(dir).read(), {
    "forma.demo.v1": '{"pin":[]}',
    "forma.language": "ru",
  });
  for (const wrong of [null, [], "x", { other: "1" }, { "forma.x": 1 }])
    assert.equal(await copy.save(wrong), false);
  assert.equal((await copy.read())["forma.language"], "ru");
  // A power cut can leave the file cut or empty.
  writeFileSync(join(dir, "page.json"), "\0\0");
  assert.deepEqual(await copy.read(), {});
});

test("quitting counts answers in progress, not finished ones", () => {
  const streams = turns();
  const view = { write: () => true, end() {}, once() {} };
  const open = (clientId: string) =>
    streams.open("/__forma/claude", { clientId, key: clientId } as TurnRequest, view);
  const a = open("a"),
    b = open("b");
  assert.equal(streams.running(), 2);
  a.write('{"turnDone":true}\n');
  assert.equal(streams.running(), 1);
  a.write('{"tasks":[{"kind":"command"}]}\n');
  assert.equal(streams.running(), 2);
  a.write('{"tasks":[]}\n');
  b.end();
  assert.equal(streams.running(), 0);
  a.end();
});

test("the server of the app gives out its page and nothing else", async (t) => {
  const dir = folder(t),
    page = join(dir, "page"),
    port = 20000 + (process.pid % 20000);
  mkdirSync(join(page, "assets"), { recursive: true });
  writeFileSync(join(page, "index.html"), "<title>Forma</title>");
  writeFileSync(join(page, "assets", "a.js"), "1");
  writeFileSync(join(dir, "secret.js"), "secret");
  const server = spawn(
    process.execPath,
    [join(import.meta.dirname, "../../src/server/main.ts"), page, String(port)],
    {
      env: {
        ...process.env,
        FORMA_APP: "1",
        SHELL: script(dir, 'export CODEX_HOME="$HOME/none"; eval "$2"\n'),
        FORMA_DATA_DIR: join(dir, "data"),
        CLAUDE_CONFIG_DIR: join(dir, "claude"),
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  t.after(() => server.kill("SIGKILL"));
  await once(server.stdout, "data");
  // fetch() tidies the address and the host before sending them.
  const get = (path: string, headers = {}) =>
    new Promise<{ status?: number; body: string; cache?: string }>((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, headers }, (res) => {
        let body = "";
        res.on("data", (x) => (body += x));
        res.on("end", () =>
          resolve({ status: res.statusCode, body, cache: res.headers["cache-control"] }),
        );
      })
        .on("error", reject)
        .end(),
    );
  assert.match((await get("/")).body, /<title>Forma/);
  assert.match((await get("/assets/a.js")).cache!, /immutable/);
  for (const path of ["/../secret.js", "/%2e%2e/secret.js", "/assets", "/none.js", "/a.txt"])
    assert.equal((await get(path)).status, 404, path);
  assert.equal((await get("/", { host: "evil.example:" + port })).status, 403);
  await assert.rejects(get("/%zz"));

  const ask = (data: object, origin = "http://127.0.0.1:" + port) =>
    fetch(`http://127.0.0.1:${port}/__forma/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forma": "1", Origin: origin },
      body: JSON.stringify(data),
    });
  assert.deepEqual(await (await ask({ action: "running" })).json(), { running: 0 });
  assert.equal((await ask({ action: "running" }, "http://evil.example")).status, 403);
  assert.ok((await ask({ action: "page", save: { "forma.language": "en" } })).ok);
  assert.match(readFileSync(join(dir, "data", "page.json"), "utf8"), /forma\.language/);

  // The app is gone, so its end of the pipe is closed.
  server.stdin!.end();
  assert.deepEqual(await once(server, "exit"), [0, null]);
});
