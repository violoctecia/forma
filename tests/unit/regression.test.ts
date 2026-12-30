import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { turns } from "../../src/server/sessions/turn-stream.ts";
import { historyDelta } from "../../src/server/sessions/history-delta.ts";
import { replyReader } from "../../src/server/sessions/reply-reader.ts";
import { claudeOptions } from "../../src/server/claude/claude-options.ts";
import { codexQuestions, answerCodex } from "../../src/server/codex/codex-input.ts";
import type { CanUseTool, ElicitationRequest } from "@anthropic-ai/claude-agent-sdk";
import type { Step, Wire } from "../../src/shared/types.ts";
import { russian } from "./russian.ts";
import { msg } from "../../src/shared/i18n/text.ts";

// A page that keeps what it was sent.
interface Sink extends EventEmitter {
  frames: Wire[];
  code?: number;
  finished?: boolean;
  write(line: string): void;
  writeHead(status: number): Sink;
  end(): void;
}
test("Reload, isolated handles, lost receipt, pending approval and explicit stop", () => {
  const channel = turns(),
    token = { clientId: "one", key: "secret" };
  const sink = (): Sink =>
    Object.assign(new EventEmitter(), {
      frames: [] as Wire[],
      write(s: string) {
        this.frames.push(JSON.parse(s));
      },
      writeHead(this: Sink, n: number) {
        this.code = n;
        return this;
      },
      end(this: Sink) {
        this.finished = true;
      },
    });
  const a = sink(),
    b = sink(),
    c = sink(),
    d = sink();
  const job = channel.open("/test", token, a);
  let stopped = 0;
  job.once("close", () => stopped++);
  job.write('{"item":"a","delta":"one"}');
  a.emit("close");
  job.write('{"delta":"two"}');
  job.write('{"approval":{"id":"a"}}');
  channel.connect(null, { ...token, key: "bad" }, c);
  assert.equal(c.code, 410);
  channel.connect("/test", { ...token, text: "other" }, d);
  assert.equal(d.code, 409);
  channel.connect(null, token, b);
  assert.equal(stopped, 0);
  assert.equal(b.frames[0].text, "onetwo");
  assert.equal(b.frames[1].approval.id, "a");
  channel.connect(null, { ...token, action: "stop-turn" }, sink());
  assert.equal(stopped, 1);
  assert.ok(b.finished);
});
test("History replays exact deltas and falls back on a missed revision", () => {
  const diff = historyDelta();
  let snap: number[] = [];
  for (const [i, rows] of [
    [1, 2, 3],
    [1, 2, 3, 4],
    [1, 3, 4],
    [1, 8, 3, 4],
    [1, 2, 3, 4],
    [9],
    [],
  ].entries()) {
    const r = diff("a", String(i), String(i + 1), rows);
    if (r.messages) snap = r.messages;
    else {
      const { start, tail, rows: part } = r.patch!;
      snap = snap.slice(0, start).concat(part, snap.slice(snap.length - tail));
    }
    assert.deepEqual(snap, rows);
  }
  assert.deepEqual(diff("a", "3", "9", [1]), { messages: [1] });
});
test("Only read linked public rows, lazily and by page", async () => {
  let calls = 0;
  const read = replyReader([], "", [
    async () => {
      calls++;
      return [
        { role: "user", text: "question" },
        { role: "assistant", text: "x".repeat(20000) },
        { role: "assistant", progress: true, text: "hidden" },
      ];
    },
  ]);
  assert.ok((await read!({ message_id: "chat:2" })).isError);
  assert.equal(calls, 0);
  const page = async (offset: number) =>
    JSON.parse(
      ((await read!({ message_id: "chat:1", offset })).content[0] as { text: string }).text,
    );
  const a = await page(0),
    b = await page(a.next_offset);
  assert.ok(a.reference_only);
  assert.equal(a.next_offset, 16000);
  assert.equal(calls, 1);
  assert.ok(!b.text.includes("hidden"));
});
test("Claude question, cancellation, explicit form and URL rejection", async () => {
  const q = codexQuestions((e) => {
    if (e.approval) answerCodex(e.approval.id, ["Choice"]);
  });
  const opts = await claudeOptions(process.cwd(), "ask", async () => false, q);
  const c = new AbortController();
  const context = c as unknown as Parameters<CanUseTool>[2];
  const req = {
    mode: "form",
    message: "Select",
    requestedSchema: { type: "object", properties: { pick: { type: "string", enum: ["Choice"] } } },
  } as unknown as ElicitationRequest;
  assert.equal((await opts.onElicitation(req, context)).content.pick, "Choice");
  assert.equal((await opts.onElicitation({ ...req, mode: "url" }, context)).action, "cancel");
  c.abort();
  assert.equal(
    (await opts.canUseTool("AskUserQuestion", { questions: [] }, context)).behavior,
    "deny",
  );
});
test("Text bursts preserve the first word, approval order, next item and final tail", () => {
  const res = Object.assign(new EventEmitter(), {
    frames: [] as Wire[],
    write(s: string) {
      this.frames.push(JSON.parse(s));
    },
    end() {},
  });
  const job = turns().open("/", { clientId: "one" }, res);
  for (let i = 0; i < 345; i++) job.write(JSON.stringify({ delta: "x", item: "1" }));
  assert.equal(res.frames[1].delta, "x");
  job.write('{"approval":{"id":"a"}}');
  assert.ok(res.frames.length < 12);
  assert.equal(res.frames.map((x) => x.delta).join("").length, 345);
  assert.equal(res.frames.at(-1).approval.id, "a");
  job.write('{"item":"2","delta":"a"}');
  job.write('{"item":"2","delta":"b"}');
  job.end();
  assert.equal(job.state.text, "ab");
});
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// A page that keeps only the last line.
interface Receiver extends EventEmitter {
  endFrame?: string;
  write(): void;
  writeHead(): Receiver;
  end(line?: string): void;
}
test("Recover a finished, broken or uncertain request after server restart without rerunning it", () => {
  const dir = mkdtempSync(join(tmpdir(), "forma-receipt-"));
  try {
    for (const [status, frame] of Object.entries({
      started: {},
      accepted: { accepted: true },
      done: { done: true },
      interrupted: { error: "stop" },
    })) {
      const token = { clientId: status, key: "key" },
        sink = Object.assign(new EventEmitter(), {
          write() {},
          end(this: Receiver, s?: string) {
            this.endFrame = s;
          },
        }) as Receiver;
      const job = turns(dir).open("/", token, sink);
      job.write(JSON.stringify(frame));
      job.end();
      const server = turns(dir);
      assert.equal(server.has(token), true);
      assert.equal(server.has({ ...token, key: "other" }), false);
      server.connect("/", token, sink);
      assert.equal(JSON.parse(sink.endFrame!).receipt, status);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("A cut turn remembers whether it was stopped, failed or lost with the server", () => {
  const dir = mkdtempSync(join(tmpdir(), "forma-ending-"));
  try {
    const sink = () =>
      Object.assign(new EventEmitter(), {
        write() {},
        end() {},
        writeHead() {
          return this;
        },
      });
    const start = (
      server: ReturnType<typeof turns>,
      clientId: string,
      session = "claude-" + clientId,
    ) => server.open("/__forma/claude", { clientId, key: clientId, session }, sink());
    let server = turns(dir);
    const asked = Date.now(),
      why = (id: string) => server.ending("claude-" + id, asked);
    start(server, "stop");
    assert.equal(why("stop"), undefined, "A running turn has not ended");
    server.connect(null, { clientId: "stop", key: "stop", action: "stop-turn" }, sink());
    assert.equal(why("stop"), "stopped");
    for (const [id, error, reason] of [
      [
        "limit",
        msg("You've reached the Claude Code limit. Check when it resets."),
        "Лимит Claude Code исчерпан. Проверь время сброса.",
      ],
      ["name", msg("Not a video: {name}", { name: "отпуск.mov" }), "Это не видео: отпуск.mov"],
      [
        "command",
        msg("Claude Code did not close. Type /exit in the terminal."),
        "Claude Code не закрылся. Введи /exit в терминале.",
      ],
      ["path", msg("Not a video: {name}", { name: "/Users/me/x" }), "error"],
      ["quote", msg("Codex declined the action. {reason}", { reason: 'ran "rm"' }), "error"],
      ["foreign", "Не открыт файл", "error"],
      ["raw", "exit code 1", "error"],
    ]) {
      const job = start(server, id);
      job.write(JSON.stringify({ error }) + "\n");
      job.end();
      assert.equal(russian(why(id)), reason);
    }
    const fine = start(server, "fine");
    fine.write('{"done":true,"session":"claude-fine"}\n');
    fine.end();
    assert.equal(why("fine"), undefined);
    // The first answer is ready, the next one in the same stream is cut.
    const two = start(server, "two");
    two.write('{"claudeReady":"x"}\n');
    const codex = server.open("/__forma/codex", { clientId: "new", key: "new" }, sink());
    codex.write('{"session":"codex-new"}\n');
    start(server, "left").write('{"session":"claude-left"}\n');
    server = turns(dir);
    assert.deepEqual(
      server.abandoned().sort(),
      ["claude-left", "codex-new"],
      "Their processes can still be running",
    );
    assert.equal(server.ending("codex-new", asked), "closed");
    assert.equal(why("left"), "closed");
    assert.deepEqual(turns(dir).abandoned(), [], "Asked about once");
    assert.equal(why("two"), undefined);
    assert.equal(
      server.ending("claude-stop", Date.now() + 60000),
      undefined,
      "A later turn has its own reason",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
import { workDetails, detail } from "../../src/server/sessions/work-detail.ts";
test("Commands and files stay outside history, limited on demand", () => {
  const d = workDetails(),
    s: Pick<Step, "details"> = {};
  d.chunk("c", "a".repeat(33000));
  d.chunk("c", "\nend\n");
  d.attach(s, { type: "commandExecution", id: "c" });
  d.attach(s, { type: "fileChange", id: "p", changes: [{ path: "x.js", diff: "+test" }] });
  assert.ok(!JSON.stringify(s).includes("+test"));
  assert.equal(detail("c"), null);
  const out = detail(s.details![0].key);
  assert.ok(out!.truncated && out!.text.endsWith("\nend\n"));
  assert.equal(detail(s.details![1].key)!.text, "+test");
});
test("Claude follow-up stays with the original writer and preserves live tasks on reload", () => {
  const channel = turns(),
    token = { clientId: "parent", key: "secret" };
  const sink = () =>
    Object.assign(new EventEmitter(), {
      frames: [] as Wire[],
      write(s: string) {
        this.frames.push(JSON.parse(s));
      },
      end() {},
    }) as unknown as Sink;
  const job = channel.open("/__forma/claude", token, sink());
  job.write('{"text":"first","tasks":[{"id":"bg"}],"claudeReady":"ready"}');
  const input = { parentId: "parent", key: "secret", clientId: "second" };
  let calls = 0;
  job.offerClaude = ({ clientId }) => {
    calls++;
    job.write(JSON.stringify({ nextTurn: true, followup: clientId }));
    return true;
  };
  assert.equal(channel.offer({ ...input, key: "wrong" }, []), false);
  assert.equal(channel.offer(input, []), true);
  assert.equal(channel.offer(input, []), false);
  assert.equal(calls, 1);
  const reload = sink();
  channel.connect(null, token, reload);
  const [state] = reload.frames;
  assert.deepEqual(state.tasks, [{ id: "bg" }]);
  assert.equal(state.followup, "second");
  assert.equal(state.claudeReady, undefined);
  assert.equal(state.text, undefined);
  job.end();
  assert.equal(channel.offer({ ...input, clientId: "third" }, []), false);
});
