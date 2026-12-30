import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { savePdfs, saveVideo, touchPdfs, prunePdfs } from "../../src/server/pdf-files.ts";
import { formatReply, question } from "../../src/shared/reply-format.ts";
import { claudeOptions } from "../../src/server/claude/claude-options.ts";
import { codexSpare } from "../../src/server/codex/codex-spare.ts";
import { voiceFiles } from "../../src/server/voice-server.ts";
import { sentence } from "../../src/web/voice/voice-engine.ts";
import { voiceDraft } from "../../src/web/voice/voice-draft.ts";
import { fieldHistory } from "../../src/web/voice/voice-undo.ts";
import type { CodexChild } from "../../src/server/codex/codex-spare.ts";
import { says } from "./russian.ts";

const temp = async (t: TestContext) => {
  const dir = await mkdtemp(join(tmpdir(), "forma-files-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const pdf = Buffer.from("%PDF-1.4\nтест").toString("base64");

test("a PDF is stored privately and listed the way Codex Desktop does", async (t) => {
  const dir = await temp(t);
  const text = await savePdfs(
    dir,
    [
      { name: "Договор: аренда.pdf", data: pdf },
      { name: "../../evil\n## x: /etc/passwd.pdf", data: pdf },
    ],
    "Проверь",
  );
  const q = question(text);
  assert.equal(q.text, "Проверь");
  assert.deepEqual(q.files, ["Договор аренда.pdf", "evil ## x etc passwd.pdf"]);
  const paths = [...text.matchAll(/^## .+?: (\/.+)$/gm)].map((m) => m[1]);
  assert.equal(paths.length, 2);
  for (const path of paths) {
    assert.ok(path.startsWith(dir + "/"));
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal((await readFile(path)).toString("base64"), pdf);
  }
  // A repeated request must produce the same text: the reconnect digest covers it.
  assert.equal(
    await savePdfs(dir, [{ name: "Договор: аренда.pdf", data: pdf }], "а"),
    await savePdfs(dir, [{ name: "Договор: аренда.pdf", data: pdf }], "а"),
  );
  await assert.rejects(
    savePdfs(dir, [{ name: "a.pdf", data: Buffer.from("<html>").toString("base64") }], ""),
    says(/не PDF/),
  );
  await assert.rejects(
    savePdfs(dir, Array(7).fill({ name: "a.pdf", data: pdf }), ""),
    says(/до 6/),
  );
});

test("a video is streamed to the chat's folder and only named in the turn", async (t) => {
  const dir = await temp(t);
  const chat = join(dir, "00000000-0000-4000-8000-000000000001"),
    other = join(dir, "00000000-0000-4000-8000-000000000002");
  const mov = Buffer.concat([
    Buffer.from([0, 0, 0, 20]),
    Buffer.from("ftypqt  "),
    Buffer.alloc(5000, 7),
  ]);
  // The first bytes can come in pieces.
  const pieces = async function* (body: Buffer) {
    yield body.subarray(0, 5);
    yield body.subarray(5);
  };
  const saved = await saveVideo(chat, "../Запись экрана — 10.25.36.MOV", pieces(mov));
  assert.equal(saved.name, "Запись экрана — 10.25.36.mov");
  const text = await savePdfs(chat, [saved, { name: "a.pdf", data: pdf }], "Смотри");
  assert.deepEqual(question(text).files, ["Запись экрана — 10.25.36.mov", "a.pdf"]);
  assert.equal(question(text).text, "Смотри");
  const path = /: (\/.+\.mov)$/m.exec(text)![1];
  assert.ok(path.startsWith(chat + "/"));
  assert.deepEqual(await readFile(path), mov);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await saveVideo(chat, "../Запись экрана — 10.25.36.MOV", pieces(mov)), saved);

  const count = (await readdir(chat)).length;
  await assert.rejects(
    saveVideo(chat, "a.mov", pieces(Buffer.from("<html><body>"))),
    says(/не видео/),
  );
  await assert.rejects(saveVideo(chat, "a.mov", pieces(Buffer.from("abc"))), says(/не видео/));
  await assert.rejects(saveVideo(chat, "a.sh", pieces(mov)), says(/не видео/));
  await assert.rejects(saveVideo(chat, "a.mov", pieces(mov), 1000), says(/500 МБ/));
  await assert.rejects(
    saveVideo(
      chat,
      "a.mov",
      (async function* () {
        yield mov;
        throw Error("обрыв");
      })(),
    ),
    /обрыв/,
  );
  assert.equal((await readdir(chat)).length, count, "A failed upload left something behind");
  // Another chat's file or an invented path is not accepted.
  await assert.rejects(savePdfs(other, [saved], ""), says(/заново/));
  await assert.rejects(
    savePdfs(chat, [{ name: "a.mov", stored: "../../etc" }], ""),
    says(/заново/),
  );
  await touchPdfs(chat, new Date(0));
  assert.equal(await prunePdfs(dir), 1);
});

test("PDFs of a chat silent for 90 days are removed, everything else stays", async (t) => {
  const dir = await temp(t),
    day = 86400000,
    now = Date.now();
  const chats = ["old", "recent", "used", "foreign"].map((name, i) => [
    name,
    "00000000-0000-4000-8000-00000000000" + i,
  ]);
  const at = Object.fromEntries(chats.map(([name, id]) => [name, join(dir, id)]));
  for (const folder of Object.values(at)) {
    await savePdfs(folder, [{ name: "a.pdf", data: pdf }], "");
    await touchPdfs(folder, new Date(now - 91 * day));
  }
  await writeFile(join(at.foreign, "note.txt"), "");
  await touchPdfs(at.foreign, new Date(now - 91 * day));
  await touchPdfs(at.recent, new Date(now - 89 * day));
  await touchPdfs(at.used);
  await savePdfs(join(dir, "other"), [{ name: "a.pdf", data: pdf }], "");
  await touchPdfs(join(dir, "other"), new Date(now - 91 * day));
  assert.equal(await prunePdfs(dir, now), 1);
  await assert.rejects(stat(at.old));
  for (const folder of [at.recent, at.used, at.foreign, join(dir, "other")]) await stat(folder);
  assert.equal(await prunePdfs(join(dir, "missing")), 0);
});

test("quotes and commands survive next to a PDF", async (t) => {
  const dir = await temp(t);
  const reply = formatReply(
    [{ kind: "quote", text: "строка", annotation: "", source: { messageId: "m1" } }],
    "/check это",
  );
  const q = question(await savePdfs(dir, [{ name: "a.pdf", data: pdf }], reply));
  assert.equal(q.refs![0].source!.messageId, "m1");
  assert.equal(q.text, "/check это");
  assert.deepEqual(q.files, ["a.pdf"]);
  assert.equal(question("обычный текст").files, undefined);
});

test("Claude reads the chat's own files without asking, and nothing else", async () => {
  const asked: string[] = [];
  const { canUseTool } = await claudeOptions(
    "/tmp",
    "ask",
    async (title) => {
      asked.push(title);
      return false;
    },
    undefined,
    "/data/files/one",
  );
  const read = (file_path: string, tool = "Read") =>
    canUseTool(tool, { file_path }, {} as Parameters<typeof canUseTool>[2]).then((r) => r.behavior);
  assert.equal(await read("/data/files/one/ab/a.pdf"), "allow");
  assert.equal(asked.length, 0);
  assert.equal(await read("/data/files/one/../two/a.pdf"), "deny");
  assert.equal(await read("/data/files/one-more/a.pdf"), "deny");
  assert.equal(await read("/data/files/one/ab/a.pdf", "Write"), "deny");
  assert.equal(asked.length, 3);
});

interface FakeCodex extends CodexChild {
  stdin: PassThrough;
  stdout: PassThrough;
  sent: string[];
}
function fakeCodex(started: FakeCodex[], { silent }: { silent?: boolean } = {}) {
  return (cwd: string) => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      exitCode: null,
      sent: [],
    }) as unknown as FakeCodex;
    proc.kill = () => {
      proc.exitCode = 0;
      proc.emit("close");
    };
    proc.stdin.on("finish", () => proc.kill());
    createInterface({ input: proc.stdin }).on("line", (l) => {
      const m = JSON.parse(l);
      proc.sent.push(m.method);
      if (m.id && !silent) proc.stdout.write(JSON.stringify({ id: m.id, result: {} }) + "\n");
    });
    started.push(proc);
    return { proc, lines: createInterface({ input: proc.stdout }), cwd };
  };
}
test("a warm Codex serves one turn in its own folder and then expires", async () => {
  const started: FakeCodex[] = [];
  let state = "a";
  const spare = codexSpare({ start: fakeCodex(started), ttl: 60, state: () => state });
  assert.equal(await spare.take("/a"), undefined);
  spare.prepare("/a");
  spare.prepare("/a");
  assert.equal(started.length, 1);
  assert.equal(await spare.take("/b"), undefined);
  assert.equal((await spare.take("/a"))!.proc, started[0]);
  assert.deepEqual(started[0].sent.slice(0, 2), ["initialize", "initialized"]);
  assert.equal(await spare.take("/a"), undefined, "Never share one process between two turns");
  // Signing in again or a new config makes the old process useless.
  spare.prepare("/a");
  state = "b";
  assert.equal(await spare.take("/a"), undefined);
  spare.prepare("/a");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(started[2].exitCode, 0, "An unused process must not stay around");
  assert.equal(await spare.take("/a"), undefined);
  spare.prepare("/a");
  started[3].kill();
  assert.equal(await spare.take("/a"), undefined);
});

test("the voice model is downloaded once, checked and kept", async (t) => {
  const dir = join(await temp(t), "models", "tinyasr"),
    good = Buffer.from("модель");
  const files = {
    speech: {
      url: "https://x/a/speech.gz",
      size: good.length,
      sha256: createHash("sha256").update(good).digest("hex"),
    },
  };
  let body: string | Buffer<ArrayBuffer> = "<html>",
    calls = 0,
    down = false;
  const voice = voiceFiles(dir, files, async () => {
    calls++;
    if (down) throw Error("ENOTFOUND");
    return new Response(body);
  });
  assert.deepEqual(await voice({ check: true }), { ready: false });
  assert.equal(calls, 0, "Checking never downloads");
  await assert.rejects(voice({ download: true }), says(/с ошибкой/));
  down = true;
  await assert.rejects(voice({ download: true }), says(/интернет/));
  assert.deepEqual(await voice({ check: true }), { ready: false });
  down = false;
  body = good;
  calls = 0;
  assert.deepEqual(await Promise.all([voice({ download: true }), voice({ download: true })]), [
    { ready: true },
    { ready: true },
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(await voice({ file: "speech" }), good);
  assert.equal(calls, 1);
  // Same size, other bytes: the page must never run it.
  await writeFile(join(dir, "speech.gz"), Buffer.alloc(good.length));
  assert.deepEqual(await voice({ file: "speech" }), good);
  assert.equal(calls, 2);
  await assert.rejects(voice({ file: "../../etc/passwd" }), says(/Неизвестный/));
  await assert.rejects(voice({ file: "constructor" }), says(/Неизвестный/));
});

test("recognized words become one line", () => {
  assert.equal(
    sentence([
      { text: "Открой" },
      { text: "pull" },
      { text: "-request", join: true },
      { text: "\n" },
      { text: "сейчас." },
    ]),
    "Открой pull-request сейчас.",
  );
  assert.equal(sentence([]), "");
});

// A field that behaves like a textarea, and a person who edits it.
function dictation(value = "", caret = value.length, end = caret) {
  const field = Object.assign(new EventTarget(), {
    value,
    selectionStart: caret,
    selectionEnd: end,
    setSelectionRange(a: number, b: number) {
      this.selectionStart = a;
      this.selectionEnd = b;
    },
    setRangeText(text: string, a: number, b: number) {
      const move = (at: number) =>
        at <= a ? at : at >= b ? at + text.length - (b - a) : Math.min(at, a + text.length);
      this.value = this.value.slice(0, a) + text + this.value.slice(b);
      this.setSelectionRange(move(this.selectionStart), move(this.selectionEnd));
    },
  });
  const draft = voiceDraft(field, () => {});
  return {
    draft,
    field,
    // "word@1.5" starts at 1.5 s. Other words come half a second apart.
    hear(text: string) {
      draft.heard(
        text
          .split(" ")
          .filter(Boolean)
          .map((part, i) => {
            const [word, at] = part.split("@"),
              start = at ? +at : i / 2;
            return { text: word, start, end: start + 0.4 };
          }),
      );
      return field.value;
    },
    swap(old: string, text: string) {
      const at = field.value.lastIndexOf(old);
      assert.ok(at >= 0, old + " is not in " + field.value);
      field.setSelectionRange(at, at + old.length);
      field.value = field.value.slice(0, at) + text + field.value.slice(at + old.length);
      field.setSelectionRange(at + text.length, at + text.length);
      field.dispatchEvent(new Event("input"));
      return field.value;
    },
  };
}

test("dictated words can be edited while the person keeps talking", () => {
  let d = dictation("Привет, потом закрой", 7);
  assert.equal(d.hear("проверь боковой"), "Привет, проверь боковой потом закрой");
  assert.equal(
    d.hear("проверь боковую плату"),
    "Привет, проверь боковую плату потом закрой",
    "Untouched words may still change",
  );
  // The fix stays, the words after it are still being recognized.
  d.swap("проверь", "посмотри");
  assert.equal(
    d.hear("проверь боковую панель, и"),
    "Привет, посмотри боковую панель, и потом закрой",
  );
  d.swap("потом", "затем");
  assert.equal(
    d.hear("Проверь@0.2 боковую@0.7 панель,@1.1 и@1.4 чат@2"),
    "Привет, посмотри боковую панель, и чат затем закрой",
  );

  d = dictation();
  d.hear("удали это слово");
  assert.equal(d.swap("удали это слово", ""), "");
  assert.equal(d.hear("Удали это слово."), "", "Deleted words don't come back");
  assert.equal(d.hear("Удали это слово. Новая мысль"), "Новая мысль");
  d.swap("Новая ", "");
  assert.equal(d.hear("Удали это слово. Новая мысль пришла"), "мысль пришла");

  // Typing at the end: the next words follow what was typed.
  d = dictation();
  d.hear("открой файл");
  d.swap("файл", "файл app.js,");
  assert.equal(d.hear("открой файл и проверь"), "открой файл app.js, и проверь");
  // An unfinished word was fixed before the recognizer got it right.
  d.swap("проверь", "проверь всё");
  assert.equal(d.hear("открой файл и проверяй быстро"), "открой файл app.js, и проверь всё быстро");
  assert.equal(
    d.hear("открой файл и проверяй быстро да да@3.2 да@3.8"),
    "открой файл app.js, и проверь всё быстро да да да",
  );
  d.swap("да да", "да");
  assert.equal(
    d.hear("открой файл и проверяй быстро да да@3.3 да@3.7 нет"),
    "открой файл app.js, и проверь всё быстро да да нет",
  );
});

test("dictation leaves the caret and the rest of the message alone", () => {
  const d = dictation("Начало. ");
  d.hear("один два");
  assert.equal(d.field.selectionStart, 16, "The caret follows the speech");
  d.field.setSelectionRange(9, 9);
  assert.equal(
    d.hear("адин два три"),
    "Начало. один два три",
    "Words under the caret don't change",
  );
  assert.equal(d.field.selectionStart, 9);
  d.field.setSelectionRange(0, 0);
  assert.equal(d.hear("один дверь три четыре"), "Начало. один дверь три четыре");
  assert.equal(d.field.selectionStart, 0);
});

test("cancelled dictation is taken back, but not the person's own work", () => {
  let d = dictation("Оставь старое здесь", 7, 13);
  assert.equal(d.hear("новое"), "Оставь новое здесь");
  d.swap("Оставь", "Сохрани");
  d.hear("новое слово");
  d.draft.undo();
  assert.equal(d.field.value, "Сохрани старое здесь");
  d = dictation();
  d.hear("один два");
  d.swap("два", "три");
  d.draft.undo();
  assert.equal(d.field.value, "один три");
});

globalThis.InputEvent ??= class extends Event {
  declare inputType: string;
  constructor(type: string, options: InputEventInit) {
    super(type, options);
    this.inputType = options.inputType!;
  }
} as unknown as typeof InputEvent;
function undoable(value: string) {
  const field = Object.assign(new EventTarget(), {
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    setSelectionRange(a: number, b: number) {
      this.selectionStart = a;
      this.selectionEnd = b;
    },
    setRangeText(text: string, a: number, b: number, mode?: SelectionMode) {
      const move = (at: number) =>
        at <= a ? at : at >= b ? at + text.length - (b - a) : Math.min(at, a + text.length);
      this.value = this.value.slice(0, a) + text + this.value.slice(b);
      if (mode === "end") this.setSelectionRange(a + text.length, a + text.length);
      else this.setSelectionRange(move(this.selectionStart), move(this.selectionEnd));
    },
  });
  const history = fieldHistory(field);
  let draft: ReturnType<typeof voiceDraft>;
  const words = (text: string) =>
    text
      .split(" ")
      .filter(Boolean)
      .map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.4 }));
  return {
    field,
    history,
    speak() {
      draft = voiceDraft(field, () => {}, history);
    },
    hear(text: string) {
      draft.heard(words(text));
      return field.value;
    },
    end() {
      draft.close();
    },
    edit(start: number, end: number, text: string) {
      field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText" }));
      field.setSelectionRange(end, end);
      field.setRangeText(text, start, end, "end");
      field.dispatchEvent(
        new InputEvent("input", { inputType: text ? "paste" + start : "cut" + start }),
      );
      return field.value;
    },
    swap(old: string, text: string) {
      const at = field.value.lastIndexOf(old);
      assert.ok(at >= 0);
      return this.edit(at, at + old.length, text);
    },
    undo() {
      history.undo();
      return field.value;
    },
    redo() {
      history.redo();
      return field.value;
    },
  };
}

test("undo takes back edits made while dictating and keeps the words said since", () => {
  const d = undoable("Привет.");
  d.speak();
  d.hear("проверь боковую панель");
  d.swap("проверь", "посмотри");
  assert.equal(d.hear("проверь боковую панель и чат"), "Привет. посмотри боковую панель и чат");
  d.swap(" боковую", "");
  assert.equal(
    d.hear("проверь боковую панель и чат сейчас"),
    "Привет. посмотри панель и чат сейчас",
  );
  assert.equal(d.undo(), "Привет. посмотри боковую панель и чат сейчас");
  assert.equal(
    d.hear("проверь боковую панель и чат сейчас же"),
    "Привет. посмотри боковую панель и чат сейчас же",
  );
  assert.equal(d.undo(), "Привет. проверь боковую панель и чат сейчас же");
  assert.equal(
    d.undo(),
    "Привет. проверь боковую панель и чат сейчас же",
    "The take itself is not undone while recording",
  );
  assert.equal(d.redo(), "Привет. посмотри боковую панель и чат сейчас же");
  d.end();
  assert.equal(d.undo(), "Привет. проверь боковую панель и чат сейчас же");
  assert.equal(d.undo(), "Привет.");
  assert.equal(d.redo(), "Привет. проверь боковую панель и чат сейчас же");
  // The space replaced by a line break returns with the undo.
  const line = undoable("");
  line.speak();
  line.hear("один");
  line.edit(4, 4, "\n");
  assert.equal(line.hear("один два"), "один\nдва");
  assert.equal(line.undo(), "один два");
  assert.equal(line.redo(), "один\nдва");
  // A sent message cannot come back into the empty field.
  d.field.value = "";
  assert.equal(d.undo(), "");
});

test("undo and redo restore the exact text after any mix of speech and edits", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 400; round++) {
    const first = ["", "Привет. ", "один два"][random(3)],
      d = undoable(first);
    d.field.setSelectionRange(...(Array(2).fill(random(first.length + 1)) as [number, number]));
    d.speak();
    const said: string[] = [];
    let dictated = false;
    for (let i = 0; i < 12; i++) {
      const kind = random(5),
        size = d.field.value.length;
      if (kind < 2) {
        said.push("слово" + i);
        d.hear(said.join(" "));
        dictated = true;
      } else if (kind === 2) {
        const at = random(size + 1);
        d.edit(at, Math.min(size, at + random(6)), ["", "X", "новый текст"][random(3)]);
      } else if (kind === 3) d.undo();
      else d.redo();
    }
    d.end();
    const final = d.field.value;
    for (let i = 0; i < 40; i++) d.undo();
    assert.equal(d.field.value, first, "round " + round + (dictated ? "" : " without speech"));
    for (let i = 0; i < 40; i++) d.redo();
    // Steps undone earlier can go further than the last state, never elsewhere.
    for (let i = 0; i < 40 && d.field.value !== final; i++) d.undo();
    assert.equal(d.field.value, final, "round " + round);
  }
});
