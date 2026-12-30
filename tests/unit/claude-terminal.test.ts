import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeClaudeTerminal, closeOrphans } from "../../src/server/claude/claude-terminal.ts";
import { says } from "./russian.ts";

const uid = "11111111-1111-4111-8111-111111111111";

test("only an idle Claude terminal of this chat is closed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "forma-terminal-"));
  const procs: ChildProcess[] = [];
  t.after(async () => {
    for (const p of procs) p.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true });
  });
  async function open(change = {}, script = "") {
    const proc = spawn(
      process.execPath,
      ["-e", script + "setInterval(()=>{},1e3);console.log(1)"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    procs.push(proc);
    await once(proc.stdout, "data");
    const procStart = execFileSync("ps", ["-o", "lstart=", "-p", String(proc.pid)], {
      env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    }).toString();
    const save = (more?: object) =>
      writeFile(
        join(dir, proc.pid + ".json"),
        JSON.stringify({
          pid: proc.pid,
          sessionId: uid,
          kind: "interactive",
          entrypoint: "cli",
          status: "idle",
          procStart,
          ...change,
          ...more,
        }),
      );
    await save();
    return { proc, save, running: () => proc.exitCode === null && proc.signalCode === null };
  }
  const drop = async ({ proc }: { proc: ChildProcess }) => {
    proc.kill("SIGKILL");
    await once(proc, "exit");
  };

  const other = await open({ sessionId: "22222222-2222-4222-8222-222222222222" });
  await closeClaudeTerminal(dir, uid);

  const mine = await open({ status: "busy" });
  await assert.rejects(closeClaudeTerminal(dir, uid), says(/занят/));
  await mine.save({ status: "shell" });
  await assert.rejects(closeClaudeTerminal(dir, uid), says(/занят/));
  await mine.save({ status: "idle", procStart: "Mon Jan  1 00:00:00 2024" });
  await assert.rejects(
    closeClaudeTerminal(dir, uid),
    says(/не в терминале/),
    "A reused pid is somebody else's process",
  );
  await mine.save({ status: "idle", entrypoint: "claude-vscode" });
  await assert.rejects(closeClaudeTerminal(dir, uid), says(/не в терминале/));
  assert.ok(mine.running());
  await mine.save({ status: "idle" });
  const gone = once(mine.proc, "exit");
  await closeClaudeTerminal(dir, uid);
  assert.deepEqual(await gone, [null, "SIGTERM"]);

  const stubborn = await open({}, "process.on('SIGTERM',()=>{});");
  await assert.rejects(closeClaudeTerminal(dir, uid, 300), /\/exit/);
  assert.ok(stubborn.running(), "Never force it");
  await drop(stubborn);
  assert.ok(other.running(), "Other chats stay open");
});

test("only turns a crashed Forma left behind are closed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "forma-orphans-"));
  const pids: number[] = [];
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  t.after(async () => {
    for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
    await rm(dir, { recursive: true, force: true });
  });
  // The shell exits at once, as a crashed Forma does, and the system adopts its child.
  async function open(
    n: number,
    {
      orphan = true,
      ...change
    }: { orphan?: boolean; entrypoint?: string; procStart?: string } = {},
  ) {
    const script = "setInterval(()=>{},1e3)";
    let pid: number;
    if (orphan)
      pid = Number(
        execFileSync("/bin/sh", [
          "-c",
          '"$0" -e "$1" >/dev/null 2>&1 & echo $!',
          process.execPath,
          script,
        ]),
      );
    else {
      const child = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
      child.unref();
      pid = child.pid!;
    }
    pids.push(pid);
    const procStart = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    }).toString();
    const sessionId = String(n).repeat(8) + "-1111-4111-8111-111111111111";
    await writeFile(
      join(dir, pid + ".json"),
      JSON.stringify({
        pid,
        sessionId,
        kind: "interactive",
        entrypoint: "sdk-cli",
        status: "busy",
        procStart,
        ...change,
      }),
    );
    return { pid, chat: "claude-" + sessionId };
  }
  const left = await open(1),
    terminal = await open(2, { entrypoint: "cli" }),
    owned = await open(3, { orphan: false }),
    foreign = await open(4),
    reused = await open(5, { procStart: "Mon Jan  1 00:00:00 2024" });
  assert.deepEqual(
    await closeOrphans(
      [left, terminal, owned, reused].map((x) => x.chat).concat("codex-1", left.chat, null!),
      dir,
    ),
    [left.pid],
  );
  for (let i = 0; i < 100 && alive(left.pid); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(left.pid), false);
  for (const other of [terminal, owned, foreign, reused]) assert.ok(alive(other.pid));
  assert.deepEqual(await closeOrphans([], dir), []);
});
